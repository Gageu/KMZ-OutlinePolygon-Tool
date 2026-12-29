// Site groups. Each group of project features gets its own verified outline.
// The project lists the groups, and every feature carries the id of its group.
import { LocalProjection } from './geo.js';
import { pointInPolygon, pointToSegmentDistSq, segmentToSegmentDistSq } from './geometry.js';
import { OptimizerSession } from './polygonOptimizer.js';

export const maxGroups = 20;

// One imported feature can hold several sites, such as a multipolygon. Its
// pieces are its paths, or its points when it has no paths.
const pieceCount = (f) => f.polylines.length || f.points.length;
const pieceCoords = (f, i) => (f.polylines.length ? f.polylines[i] : [f.points[i]]);
const keyOf = (at, i) => at + ':' + i;
export function piece(f, list, group = f.group) {
  const next = { ...f, group };
  if (f.polylines.length) {
    next.polylines = list.map((i) => f.polylines[i]);
    if (f.holes?.length) next.holes = list.map((i) => f.holes[i] || []);
    // Loose points stay with the first path, so a feature keeps its type.
    next.points = list.includes(0) ? f.points : [];
  } else next.points = list.map((i) => f.points[i]);
  next.vertexCount = next.polylines.reduce((n, path) => n + path.length, next.points.length);
  return next;
}
// Give each piece a group. A feature is split only when its pieces differ.
function regroup(features, choose) {
  return features.flatMap((f, at) => {
    const sets = new Map();
    for (let i = 0; i < pieceCount(f); i++) {
      const id = choose(at, i, f);
      if (!sets.has(id)) sets.set(id, []);
      sets.get(id).push(i);
    }
    if (sets.size < 2) {
      const [id] = sets.keys();
      return f.group === id ? [f] : [{ ...f, group: id }];
    }
    return [...sets].map(([id, list]) => piece(f, list, id));
  });
}
export const countPieces = (features) => features.reduce((n, f) => n + pieceCount(f), 0);

// Repeatable pseudo-random numbers, so the same site always groups the same way.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gap = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
function nearest(p, centers) {
  let best = 0,
    d = Infinity;
  centers.forEach((c, i) => {
    const next = gap(p, c);
    if (next < d) [best, d] = [i, next];
  });
  return [best, d];
}
// k-means with k-means++ starts. Keep the best of several starts, because one
// start can settle on a poor split.
export function kMeans(points, k) {
  const next = random(k);
  let best = null;
  for (let start = 0; start < 10; start++) {
    let centers = [points[Math.floor(next() * points.length)]];
    while (centers.length < k) {
      const far = points.map((p) => nearest(p, centers)[1]);
      let left = next() * far.reduce((a, b) => a + b, 0);
      let i = far.findIndex((d) => d > 0 && (left -= d) <= 0);
      if (i < 0) i = far.indexOf(Math.max(...far));
      centers.push(points[i]);
    }
    let labels = [],
      total = 0;
    for (let round = 0; round < 60; round++) {
      const found = points.map((p) => nearest(p, centers));
      const moved = found.some(([c], i) => c !== labels[i]);
      labels = found.map(([c]) => c);
      total = found.reduce((n, [, d]) => n + d, 0);
      if (!moved) break;
      const sums = centers.map(() => ({ x: 0, y: 0, n: 0 }));
      points.forEach((p, i) => {
        const s = sums[labels[i]];
        s.x += p.x;
        s.y += p.y;
        s.n++;
      });
      centers = sums.map((s, i) => (s.n ? { x: s.x / s.n, y: s.y / s.n } : centers[i]));
    }
    const used = new Set(labels).size;
    if (!best || used > best.used || (used === best.used && total < best.total))
      best = { centers, labels, total, used };
  }
  return best;
}

function middle(coords, plane) {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of coords) {
    const { x, y } = plane.toLocal(...c);
    [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  }
  return { x: (w + e) / 2, y: (s + n) / 2 };
}
// Split the site into k groups by distance. Features that are filtered out join
// the nearest group, so including them later does not start another outline.
export function autoGroup(features, included, k) {
  if (!Number.isInteger(k) || k < 2 || k > maxGroups) throw Error(`Choose from 2 to ${maxGroups} groups.`);
  const site = features.filter(included);
  if (!site.length) throw Error('Include site features before grouping them.');
  const plane = new LocalProjection(site.flatMap((f) => [...f.points, ...f.polylines.flat()]));
  const centers = site.flatMap((f) =>
    Array.from({ length: pieceCount(f) }, (_, i) => middle(pieceCoords(f, i), plane)),
  );
  const places = new Set(centers.map((c) => c.x.toFixed(2) + ',' + c.y.toFixed(2))).size;
  if (places < k)
    throw Error(
      places < 2
        ? 'Grouping needs at least two separate features.'
        : `These features are in ${places} separate places. Choose ${places} groups or fewer.`,
    );
  // Number the groups from north to south.
  const found = kMeans(centers, k).centers.sort((a, b) => b.y - a.y || a.x - b.x);
  return {
    groups: found.map((_, i) => ({ id: 'g' + (i + 1), name: 'Group ' + (i + 1) })),
    features: regroup(features, (_, i, f) => 'g' + (nearest(middle(pieceCoords(f, i), plane), found)[0] + 1)),
  };
}

function newGroup(groups) {
  if (groups.length >= maxGroups) throw Error(`A project holds up to ${maxGroups} groups.`);
  let n = 1;
  while (groups.some((g) => g.id === 'g' + n || g.name.toLowerCase() === 'group ' + n)) n++;
  return { id: 'g' + n, name: 'Group ' + n };
}
// Move picked pieces to a group, or to a new one when no id is given.
export function moveToGroup({ features, groups }, picked, id) {
  if (!picked.size) throw Error('Select features on the map first.');
  let list = groups;
  let all = features;
  if (!list.length) {
    if (picked.size >= countPieces(features)) throw Error('Leave at least one feature out of the new group.');
    list = [newGroup([])];
    all = features.map((f) => ({ ...f, group: list[0].id }));
  }
  const added = id ? list.find((g) => g.id === id) : newGroup(list);
  if (!id) list = [...list, added];
  const next = tidy({
    groups: list,
    features: regroup(all, (at, i, f) => (picked.has(keyOf(at, i)) ? added.id : f.group)),
  });
  return { ...next, group: added };
}
// Drop groups that lost every feature. One remaining group is one outline.
export function tidy({ features, groups }) {
  const kept = groups.filter((g) => features.some((f) => f.group === g.id));
  const loose = features.some((f) => !kept.some((g) => g.id === f.group));
  return { features, groups: kept.length + loose > 1 ? kept : [] };
}

export const ungrouped = { id: '', name: 'Ungrouped' };
// Groups in order, each with its features. Later additions stay visible as
// Ungrouped until someone places them.
export function groupSets(groups, features) {
  if (!groups.length) return [{ ...ungrouped, features }];
  const known = new Set(groups.map((g) => g.id));
  const loose = features.filter((f) => !known.has(f.group));
  return [
    ...groups.map((g) => ({ ...g, features: features.filter((f) => f.group === g.id) })),
    ...(loose.length ? [{ ...ungrouped, features: loose }] : []),
  ];
}
export const groupName = (p, id) => p.groups?.find((g) => g.id === id)?.name || ungrouped.name;

export function validateGroups(groups) {
  if (
    !Array.isArray(groups) ||
    groups.length > maxGroups ||
    groups.some((g) => typeof g?.id !== 'string' || !g.id || typeof g.name !== 'string' || !g.name.trim()) ||
    new Set(groups.map((g) => g.id)).size < groups.length
  )
    throw Error('Invalid site groups.');
}

const box = (ring) => {
  const xs = ring.map((p) => p.x),
    ys = ring.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const apart = (a, b) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
function touching(a, b) {
  const plane = new LocalProjection(a);
  const [p, q] = [a, b].map((ring) => ring.map((c) => plane.toLocal(...c)));
  if (apart(box(p), box(q))) return false;
  if (pointInPolygon(p[0], q) !== 'outside' || pointInPolygon(q[0], p) !== 'outside') return true;
  return p.some((c, i) =>
    q.some((d, j) => segmentToSegmentDistSq(c, p[(i + 1) % p.length], d, q[(j + 1) % q.length]) === 0),
  );
}
// Runs in the boundary worker. One group gives the same numbers as before.
export class GroupedSession {
  constructor(sets) {
    this.sessions = sets.map(({ id, features }) => [id, new OptimizerSession(features)]);
  }
  compute(params) {
    const parts = this.sessions.map(([id, session]) => ({ id, ...session.compute(params) }));
    const sum = (read) => parts.reduce((n, part) => n + read(part), 0);
    const area = sum((r) => r.areaSqMeters),
      convex = sum((r) => r.convexAreaSqMeters);
    const overlaps = [];
    parts.forEach((a, i) =>
      parts.slice(i + 1).forEach((b) => touching(a.ringWgs84, b.ringWgs84) && overlaps.push([a.id, b.id])),
    );
    return {
      parts,
      overlaps,
      rings: parts.map((r) => r.ringWgs84),
      areaSqMeters: area,
      perimeterMeters: sum((r) => r.perimeterMeters),
      effectiveBufferMeters: Math.max(...parts.map((r) => r.effectiveBufferMeters)),
      savingsPercent: convex > 0 ? Math.max(0, ((convex - area) / convex) * 100) : 0,
      usedConvexFallback: parts.some((r) => r.usedConvexFallback),
      verification: {
        valid: parts.every((r) => r.verification.valid),
        vertexCount: sum((r) => r.verification.vertexCount),
        minClearance: Math.min(...parts.map((r) => r.verification.minClearance)),
      },
    };
  }
}

// Selection on the map. `project` turns a coordinate into a screen position.
const drawn = (f, i, project) => pieceCoords(f, i).map((c) => project(...c));
const isArea = (f) => f.type === 'polygon' || f.type === 'overlay';
export function pickAt(features, included, project, at) {
  let best = null;
  features.forEach((f, index) => {
    if (!included(f)) return;
    for (let i = 0; i < pieceCount(f); i++) {
      const path = drawn(f, i, project);
      let d = Infinity;
      if (path.length === 1) d = Math.sqrt(gap(path[0], at)) - 6;
      else {
        for (let j = 1; j < path.length; j++) d = Math.min(d, pointToSegmentDistSq(at, path[j - 1], path[j]));
        d = Math.sqrt(d);
        // Inside an area counts, but a point or line on top of it wins.
        if (isArea(f) && d > 8 && pointInPolygon(at, path) !== 'outside') d = 8;
      }
      if (d <= 8 && (!best || d < best.d)) best = { d, key: keyOf(index, i) };
    }
  });
  return best?.key;
}
export function pickInside(features, included, project, loop) {
  const area = box(loop);
  const sides = loop.map((a, i) => [a, loop[(i + 1) % loop.length]]);
  const keys = [];
  features.forEach((f, index) => {
    if (!included(f)) return;
    for (let i = 0; i < pieceCount(f); i++) {
      const path = drawn(f, i, project);
      if (apart(box(path), area)) continue;
      if (
        path.some((p) => pointInPolygon(p, loop) !== 'outside') ||
        path.slice(1).some((b, j) => sides.some(([c, d]) => segmentToSegmentDistSq(path[j], b, c, d) === 0))
      )
        keys.push(keyOf(index, i));
    }
  });
  return keys;
}
export function pickGroup(features, included, id) {
  return features.flatMap((f, at) =>
    included(f) && f.group === id ? Array.from({ length: pieceCount(f) }, (_, i) => keyOf(at, i)) : [],
  );
}
export function pickedFeatures(features, picked) {
  const lists = new Map();
  for (const key of picked) {
    const [at, i] = key.split(':').map(Number);
    if (!lists.has(at)) lists.set(at, []);
    lists.get(at).push(i);
  }
  return [...lists].map(([at, list]) => piece(features[at], list));
}
