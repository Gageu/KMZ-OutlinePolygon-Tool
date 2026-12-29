// Lighter input for the outline of a large site, so that it stays quick on a
// modest laptop. The rule depends only on the site, never on the speed of the
// computer, so one project gives the same two outlines everywhere.
import { pointToSegDistSqXY } from './geometry.js';

// Most line segments used for the quick outline and for the precise one.
export const limits = { quick: 12000, precise: 60000 };
const keyOf = (p) => Math.round(p.x * 1e3) + ',' + Math.round(p.y * 1e3);

// Join segments that meet end to end, stopping where three or more meet.
function chains(segments) {
  const ends = new Map();
  const list = [];
  const known = new Set();
  for (const [a, b] of segments) {
    const [i, j] = [keyOf(a), keyOf(b)];
    const both = i < j ? i + ' ' + j : j + ' ' + i;
    if (i === j || known.has(both)) continue;
    known.add(both);
    const side = { a, b, i, j, used: false };
    list.push(side);
    for (const key of [i, j]) ends.has(key) ? ends.get(key).push(side) : ends.set(key, [side]);
  }
  const follow = (side, from) => {
    const path = [from === side.i ? side.a : side.b];
    let key = from;
    while (side) {
      side.used = true;
      const forward = side.i === key;
      key = forward ? side.j : side.i;
      path.push(forward ? side.b : side.a);
      const met = ends.get(key);
      side = met.length === 2 ? met.find((s) => !s.used) : null;
    }
    return path;
  };
  const out = [];
  for (const side of list)
    for (const key of [side.i, side.j])
      if (!side.used && ends.get(key).length !== 2) out.push(follow(side, key));
  // What remains are closed loops.
  for (const side of list) if (!side.used) out.push(follow(side, side.i));
  return { paths: out, ends };
}

// Douglas-Peucker. Every dropped point lies within `slack` of the kept path.
function reduce(path, slack) {
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack = [[0, path.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    let far = slack * slack,
      at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = pointToSegDistSqXY(path[i].x, path[i].y, path[from].x, path[from].y, path[to].x, path[to].y);
      if (d > far) [far, at] = [d, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([from, at], [at, to]);
  }
  return path.filter((_, i) => keep[i]);
}

// `slack` is the farthest any original line lies from the lighter ones. The
// caller adds it to the buffer, so the original lines keep their full buffer.
export function lighten(segments, points, buffer, limit) {
  if (segments.length <= limit) return { segments, points, slack: 0 };
  const { paths, ends } = chains(segments);
  const loose = points.filter((p) => !ends.has(keyOf(p)));
  let best;
  for (let slack = Math.max(buffer / 2, 0.5), i = 0; i < 6; i++, slack *= 2) {
    const kept = paths.map((path) => reduce(path, slack));
    best = { kept, slack };
    if (kept.reduce((n, path) => n + path.length - 1, 0) <= limit * 0.8) break;
  }
  const seen = new Set();
  const corners = best.kept.flat().filter((p) => !seen.has(keyOf(p)) && seen.add(keyOf(p)));
  return {
    segments: best.kept.flatMap((path) => path.slice(1).map((b, i) => [path[i], b])),
    points: [...loose, ...corners],
    // Matching ends to the millimeter can move a line by that much.
    slack: best.slack + 0.002,
  };
}
