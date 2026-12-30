// Site groups. Each group of project features gets its own verified outline.
// The project lists the groups, and every feature carries the id of its group.
import { landTest } from './hollows.js';
import { LocalProjection, METERS_PER_FOOT } from './geo.js';
import { SpatialIndex, pointInPolygon, pointToSegmentDistSq, segmentToSegmentDistSq } from './geometry.js';
import { MAX_VERTICES, OptimizerSession } from './polygonOptimizer.js';
import { limits } from './thin.js';
import { checkStyle } from './symbols.js';

export const maxGroups = 20;
// Settle for coarse outlines after this many milliseconds on a slow computer.
export const timeLimit = 40000;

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

// The stretches of features that stay connected when everything closer than
// `gap` meters is joined.
function stretches(features, included, gap) {
  if (!(gap > 0)) throw Error('Enter a gap wider than 0.');
  const site = features.filter(included);
  if (!site.length) throw Error('Include site features before grouping them.');
  const plane = new LocalProjection(site.flatMap((f) => [...f.points, ...f.polylines.flat()]));
  const pieces = features.flatMap((f, at) =>
    Array.from({ length: pieceCount(f) }, (_, i) => ({
      key: keyOf(at, i),
      included: included(f),
      path: pieceCoords(f, i).map((c) => plane.toLocal(...c)),
      area: f.type === 'polygon' || f.type === 'overlay',
      holes: (f.holes?.[i] || []).map((ring) => ring.map((c) => plane.toLocal(...c))),
    })),
  );
  const used = pieces.filter((s) => s.included);
  const parent = used.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { path } of used)
    for (const p of path) [w, s, e, n] = [Math.min(w, p.x), Math.min(s, p.y), Math.max(e, p.x), Math.max(n, p.y)];
  // Compare each side only with earlier ones in the cells it comes near. A cell
  // keeps its sides by group, so sides that are already joined are skipped at once.
  const cell = Math.max(gap, Math.max(e - w, n - s) / 400, 1);
  const cells = new Map();
  const others = (at, id) => {
    const sides = cells.get(at);
    if (!sides) return [];
    for (const [root, list] of [...sides]) {
      const now = find(root);
      if (now === root) continue;
      sides.delete(root);
      const kept = sides.get(now);
      if (!kept) sides.set(now, list);
      else if (kept.length < list.length) sides.set(now, list.concat(kept));
      else for (const side of list) kept.push(side);
    }
    return [...sides].filter(([root]) => root !== find(id)).map(([, list]) => list);
  };
  const apart = (a, b, c, d) =>
    Math.max(
      Math.min(a.x, b.x) - Math.max(c.x, d.x),
      Math.min(c.x, d.x) - Math.max(a.x, b.x),
      Math.min(a.y, b.y) - Math.max(c.y, d.y),
      Math.min(c.y, d.y) - Math.max(a.y, b.y),
    ) > gap;
  used.forEach((piece, id) => {
    const lines = [piece.path, ...piece.holes.map((ring) => [...ring, ring[0]])];
    for (const [a, b] of lines.flatMap((path) => path.slice(path.length > 1 ? 1 : 0).map((b, i) => [path[i], b]))) {
      const [x0, x1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)].map((x) => Math.floor((x - w) / cell));
      const [y0, y1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)].map((y) => Math.floor((y - s) / cell));
      for (let x = x0 - 1; x <= x1 + 1; x++)
        for (let y = y0 - 1; y <= y1 + 1; y++)
          for (const list of others(x + ',' + y, id)) {
            const near = list.find(([, c, d]) => !apart(a, b, c, d) && segmentToSegmentDistSq(a, b, c, d) <= gap * gap);
            if (near) parent[find(id)] = find(near[0]);
          }
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const at = x + ',' + y;
          if (!cells.has(at)) cells.set(at, new Map());
          const sides = cells.get(at);
          const root = find(id);
          if (!sides.has(root)) sides.set(root, []);
          sides.get(root).push([id, a, b]);
        }
    }
  });
  // A piece that meets no side of an area is wholly on its land or wholly off it.
  used.forEach(({ path, area, holes }, id) => {
    if (!area) return;
    const xs = path.map((p) => p.x),
      ys = path.map((p) => p.y);
    const [x0, x1, y0, y1] = [xs, ys].flatMap((v) => [
      v.reduce((a, b) => Math.min(a, b)),
      v.reduce((a, b) => Math.max(a, b)),
    ]);
    const onLand = landTest([[path, ...holes]]);
    used.forEach(({ path: [p] }, other) => {
      if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1 || find(id) === find(other)) return;
      if (onLand(p)) parent[find(other)] = find(id);
    });
  });
  const parts = new Map();
  used.forEach((piece, i) => {
    const root = find(i);
    if (!parts.has(root)) parts.set(root, []);
    parts.get(root).push(piece);
  });
  return { parts: [...parts.values()], used, plane };
}
export const gapGroups = (features, included, gap) => stretches(features, included, gap).parts;
// The widest gap that still splits the site in two, and in three. Zero when no
// gap does.
export function siteGaps(features, included) {
  if (countPieces(features.filter(included)) < 2) return { wide: 0, next: 0 };
  const count = (gap) => gapGroups(features, included, gap).length;
  const widest = (n, high) => {
    let low = 0.01;
    if (count(low) < n) return 0;
    while (count(high) >= n) [low, high] = [high, high * 4];
    while (high - low > Math.max(0.01, low * 1e-4)) {
      const mid = (low + high) / 2;
      if (count(mid) >= n) low = mid;
      else high = mid;
    }
    return low;
  };
  const wide = widest(2, 1000);
  return { wide, next: wide && widest(3, wide * 1.001) };
}
// Split the site wherever features are more than `gap` meters apart. Every
// stretch of connected features becomes a group, whatever its shape or size.
export function splitAtGaps(features, included, gap) {
  const { parts, used, plane } = stretches(features, included, gap);
  if (parts.length < 2) throw Error('No gap is that wide, so this is one group. Enter a smaller gap.');
  if (parts.length > maxGroups)
    throw Error(`That makes ${parts.length} groups, and a project holds ${maxGroups}. Enter a wider gap.`);
  // Largest first, so the main site is Group 1.
  const ordered = parts.sort((a, b) => b.length - a.length);
  const ids = new Map(ordered.flatMap((list, i) => list.map(({ key }) => [key, 'g' + (i + 1)])));
  const spots = used.map(({ key, path }) => [ids.get(key), path[0]]);
  return {
    groups: ordered.map((_, i) => ({ id: 'g' + (i + 1), name: 'Group ' + (i + 1) })),
    // Filtered-out features join the nearest group, as they do by distance.
    features: regroup(features, (at, i, f) => {
      const id = ids.get(keyOf(at, i));
      if (id) return id;
      const p = plane.toLocal(...pieceCoords(f, i)[0]);
      return spots[nearest(p, spots.map(([, c]) => c))[0]][0];
    }),
  };
}

function newGroup(groups) {
  if (groups.length >= maxGroups) throw Error(`A project holds up to ${maxGroups} groups.`);
  let n = 1;
  while (groups.some((g) => g.id === 'g' + n || g.name.toLowerCase() === 'group ' + n)) n++;
  return { id: 'g' + n, name: 'Group ' + n };
}
// Move picked pieces to a group, or to a new one when no id is given.
export function moveToGroup({ features, groups, areaStyle }, picked, id) {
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
  // The last group becomes the whole site, so its settings become the project's.
  if (!next.groups.length) {
    for (const key of ['vertices', 'buffer', 'hollows']) if (added[key] !== undefined) next[key] = added[key];
    if (added.style) next.areaStyle = { ...areaStyle, ...added.style };
  }
  return { ...next, group: added };
}
// Leave picked pieces out of the review area. A feature is split only when some
// of its pieces stay in.
export function leavePicked(features, picked) {
  return features.flatMap((f, at) => {
    const [chosen, rest] = [[], []];
    for (let i = 0; i < pieceCount(f); i++) (picked.has(keyOf(at, i)) ? chosen : rest).push(i);
    if (!chosen.length) return [f];
    if (!rest.length) return [{ ...f, off: true }];
    return [piece(f, rest), { ...piece(f, chosen), off: true }];
  });
}
// Drop groups that lost every feature. One remaining group is one outline.
export function tidy({ features, groups }) {
  const kept = groups.filter((g) => features.some((f) => f.group === g.id));
  const loose = features.some((f) => !kept.some((g) => g.id === f.group));
  return { features, groups: kept.length + loose > 1 ? kept : [] };
}

// Give the features of a newer file the group and filter state of the ones they
// replace. Features that share a folder, name and type are matched in order.
// `unsure` counts the ones to check by hand.
export function carryOver(before, after) {
  const key = (f) => JSON.stringify([f.folderId, f.name, f.type]);
  const sort = (list) => {
    const byKey = new Map();
    for (const f of list) byKey.set(key(f), [...(byKey.get(key(f)) || []), f]);
    return byKey;
  };
  const old = sort(before),
    fresh = sort(after),
    turn = new Map();
  let unsure = 0;
  const features = after.map((f) => {
    const k = key(f),
      twins = old.get(k) || [],
      n = turn.get(k) || 0;
    turn.set(k, n + 1);
    const alike = twins.every((x) => x.group === twins[0].group && !x.off === !twins[0].off);
    const was = alike ? twins[0] : twins[n];
    if (!was || (!alike && twins.length !== fresh.get(k).length)) unsure++;
    return { ...f, ...(was?.group && { group: was.group }), ...(was?.off && { off: true }) };
  });
  return { features, unsure };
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

// What one outline is built from. A group can replace the project's vertices,
// buffer and hollow areas with its own.
export function outlineSettings(p, id) {
  const own = p.groups.find((g) => g.id === id) || {};
  const pick = (key) => own[key] ?? p[key];
  return {
    mode: p.mode,
    targetK: pick('vertices'),
    bufferMeters: pick('buffer') * (p.units === 'metric' ? 1 : METERS_PER_FOOT),
    hollowMin: pick('hollows') ? p.hollowMin : null,
  };
}

export function validateGroups(groups) {
  if (
    !Array.isArray(groups) ||
    groups.length > maxGroups ||
    groups.some((g) => typeof g?.id !== 'string' || !g.id || typeof g.name !== 'string' || !g.name.trim()) ||
    groups.some(
      ({ vertices: v, buffer: b, hollows: h }) =>
        (v !== undefined && !(Number.isInteger(v) && v >= 3 && v <= MAX_VERTICES)) ||
        (b !== undefined && !(Number.isFinite(b) && b >= 0 && b <= 40000)) ||
        ![undefined, true, false].includes(h),
    ) ||
    new Set(groups.map((g) => g.id)).size < groups.length
  )
    throw Error('Invalid site groups.');
  for (const g of groups) checkStyle(g.style);
}

const box = (ring) => {
  const xs = ring.map((p) => p.x),
    ys = ring.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const apart = (a, b) => a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
// Whether two outlines share land. Each is its outer ring, then its hollows.
function touching(a, b) {
  const plane = new LocalProjection(a[0]);
  const [p, q] = [a, b].map((rings) => rings.map((ring) => ring.map((c) => plane.toLocal(...c))));
  if (apart(box(p[0]), box(q[0]))) return false;
  const holds = ([outer, ...holes], spot) =>
    pointInPolygon(spot, outer) !== 'outside' && !holes.some((h) => pointInPolygon(spot, h) === 'inside');
  if (holds(q, p[0][0]) || holds(p, q[0][0])) return true;
  const sides = (rings) => rings.flatMap((ring) => ring.map((c, i) => [c, ring[(i + 1) % ring.length]]));
  const index = new SpatialIndex(sides(q), []);
  return sides(p).some(([c, d]) => !index.isSegmentClear(c, d, 1e-6));
}
// Runs in the boundary worker. One group gives the same numbers as before.
export class GroupedSession {
  constructor(sets) {
    this.sessions = sets.map(({ id, features }) => [id, new OptimizerSession(features)]);
    const total = this.sessions.reduce((n, [, s]) => n + s.localSegments.length, 0);
    if (total <= limits.quick || sets.length < 2) return;
    for (const [, s] of this.sessions) {
      s.quickLimit = Math.max(300, Math.round((limits.quick * s.localSegments.length) / total));
      // Room for the quick and the precise result.
      s.cacheSize = 2;
    }
  }
  get large() {
    return this.sessions.some(([, session]) => session.large);
  }
  keepClear(features) {
    for (const [, session] of this.sessions) session.keepClear(features);
  }
  // `own` holds settings by group id, for groups that differ from `params`.
  compute(params, own = {}) {
    const deadline = performance.now() + timeLimit;
    const parts = this.sessions.map(([id, session]) => ({ id, ...session.compute({ deadline, ...params, ...own[id] }) }));
    const sum = (read) => parts.reduce((n, part) => n + read(part), 0);
    const area = sum((r) => r.areaSqMeters),
      convex = sum((r) => r.convexAreaSqMeters);
    const overlaps = [];
    parts.forEach((a, i) =>
      parts.slice(i + 1).forEach((b) => touching([a.ringWgs84, ...a.holesWgs84], [b.ringWgs84, ...b.holesWgs84]) && overlaps.push([a.id, b.id])),
    );
    return {
      parts,
      overlaps,
      rings: parts.map((r) => r.ringWgs84),
      // Hollow areas left out of each outline, in the same order.
      holes: parts.map((r) => r.holesWgs84),
      hollowSqMeters: sum((r) => r.hollowSqMeters),
      slackMeters: Math.max(...parts.map((r) => r.slackMeters)),
      coarse: parts.some((r) => r.coarse),
      areaSqMeters: area,
      perimeterMeters: sum((r) => r.perimeterMeters),
      effectiveBufferMeters: Math.max(...parts.map((r) => r.effectiveBufferMeters)),
      leastBufferMeters: Math.min(...parts.map((r) => r.effectiveBufferMeters)),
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

// Why an outline cannot be used, for the parts that failed the containment check.
export function whyUnverified(parts) {
  const failed = parts.filter((r) => !r.verification.valid);
  const any = (test) => failed.some(({ verification: v }) => test(v));
  const why = any((v) => !v.allPointsInside || !v.allSegmentsInside)
    ? 'leaves part of the site outside'
    : any((v) => !v.isSimple || !v.isCCW)
      ? 'crosses itself'
      : 'comes closer to the site than the buffer allows';
  return { ids: failed.map((r) => r.id), why };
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
// The nearest site point to a spot, or the one drawn on top when two share a place.
// `reach` is how far from its center a click still counts, in pixels.
export function pointAt(features, included, project, at, reach) {
  let best = null;
  features.forEach((f, index) => {
    if (f.type !== 'point') return;
    f.points.forEach((c, i) => {
      const d = Math.sqrt(gap(project(...c), at));
      if (d <= reach && !(best?.d < d) && included(f)) best = { d, key: keyOf(index, i) };
    });
  });
  return best?.key || '';
}
// Whether a feature is at a spot. `scale` is pixels for a degree of longitude and of
// latitude there, and `reach` how close to a line or point still counts, in pixels.
export function featureAt(f, [lon, lat], [kx, ky], reach) {
  const near = (c) => ({ x: (c[0] - lon) * kx, y: (lat - c[1]) * ky });
  const spot = { x: 0, y: 0 };
  if (f.points.some((c) => gap(near(c), spot) <= reach * reach)) return true;
  return f.polylines.some((path, i) => {
    const line = path.map(near);
    if (isArea(f)) {
      if (pointInPolygon(spot, line) === 'outside') return false;
      return !f.holes?.[i]?.some((hole) => pointInPolygon(spot, hole.map(near)) === 'inside');
    }
    return line.some((b, j) => j && pointToSegmentDistSq(spot, line[j - 1], b) <= reach * reach);
  });
}
export function movePoint(features, key, coords) {
  const [at, i] = key.split(':').map(Number);
  return features.map((f, index) =>
    // Anything after the position, such as an elevation, stays.
    index === at ? { ...f, points: f.points.map((c, j) => (j === i ? [...coords, ...c.slice(2)] : c)) } : f,
  );
}
// The outlines at a spot, smallest first, so one inside another can be reached.
// With `edge`, only the line itself counts.
export function ringsAt(rings, holes, project, at, edge = false) {
  const found = [];
  rings.forEach((ring, i) => {
    const paths = [ring, ...(holes[i] || [])].map((path) => path.map((c) => project(...c)));
    const near = paths.some((path) => path.some((a, j) => pointToSegmentDistSq(at, a, path[(j + 1) % path.length]) <= 36));
    const inside =
      !edge &&
      pointInPolygon(at, paths[0]) !== 'outside' &&
      !paths.slice(1).some((hole) => pointInPolygon(at, hole) === 'inside');
    if (!near && !inside) return;
    const twice = paths[0].reduce((n, a, j, path) => {
      const b = path[(j + 1) % path.length];
      return n + a.x * b.y - b.x * a.y;
    }, 0);
    found.push([i, Math.abs(twice)]);
  });
  return found.sort((a, b) => a[1] - b[1]).map(([i]) => i);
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
