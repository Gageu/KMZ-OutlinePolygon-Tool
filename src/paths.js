// Trace long outlines quickly. A downloaded river can have over 100,000 points with
// only a few on screen, and the canvas does the work for all of them.
//
// Coordinates are pairs in a flat array, in Web Mercator from 0 to 1. A window is
// [west, north, east, south] in the same units.

// Points closer than this many pixels cannot be told apart.
const close = 0.35;
// How many lines share one box.
const span = 32;

export const nowhere = () => [Infinity, Infinity, -Infinity, -Infinity];
export const joined = ([w, n, e, s], [a, b, c, d]) => [Math.min(w, a), Math.min(n, b), Math.max(e, c), Math.max(s, d)];
// The box around the points `from` to `to`.
function boxOf(xy, from = 0, to = xy.length / 2 - 1) {
  const box = nowhere();
  for (let i = from * 2; i <= to * 2; i += 2) {
    if (xy[i] < box[0]) box[0] = xy[i];
    if (xy[i + 1] < box[1]) box[1] = xy[i + 1];
    if (xy[i] > box[2]) box[2] = xy[i];
    if (xy[i + 1] > box[3]) box[3] = xy[i + 1];
  }
  return box;
}
// Which sides of the window a box is completely past, as bits. 0 when it may show.
const past = ([w, n, e, s], a, b, c, d) => (c < w ? 1 : 0) | (a > e ? 2 : 0) | (d < n ? 4 : 0) | (b > s ? 8 : 0);
export const outside = (window, [a, b, c, d]) => past(window, a, b, c, d) > 0;

// Leave out points that are too close to the one before. The first and last stay.
function thin(xy, gap) {
  const out = new Float64Array(xy.length);
  let n = 0;
  for (let i = 0; i < xy.length; i += 2) {
    if (i && i < xy.length - 2 && Math.abs(xy[i] - out[n - 2]) + Math.abs(xy[i + 1] - out[n - 1]) < gap) continue;
    out[n++] = xy[i];
    out[n++] = xy[i + 1];
  }
  return n === xy.length ? xy : out.slice(0, n);
}

// An outline made ready to draw. `at` returns it for a scale, in pixels for the
// whole world. It is thinned again only when the scale passes a power of two.
export function makePath(xy) {
  let level, ready;
  return {
    xy,
    box: boxOf(xy),
    at(scale) {
      const next = Math.ceil(Math.log2(scale));
      if (next === level) return ready;
      level = next;
      const points = thin(xy, close / 2 ** next);
      const last = points.length / 2 - 1;
      const boxes = new Float64Array(Math.max(0, Math.ceil(last / span)) * 4);
      for (let i = 0; i * span < last; i++) boxes.set(boxOf(points, i * span, Math.min(last, (i + 1) * span)), i * 4);
      return (ready = { points, boxes, last, lengths: null });
    },
  };
}

// Walk an outline. A stretch that is completely past one side of the window becomes
// one straight line. Both stay on that side, so nothing in the window changes.
// `line` is called for each point after the first.
export function walk({ points, boxes, last }, window, line) {
  let sides = 0;
  for (let i = 0; i * span < last; i++) {
    const from = i * span,
      b = i * 4;
    const now = past(window, boxes[b], boxes[b + 1], boxes[b + 2], boxes[b + 3]);
    // Go on with the same straight line while there is a side they all are past.
    if (now & sides) {
      sides &= now;
      continue;
    }
    if (sides) line(points[from * 2], points[from * 2 + 1]);
    sides = now;
    if (now) continue;
    for (let k = from + 1, to = Math.min(last, from + span); k <= to; k++) line(points[k * 2], points[k * 2 + 1]);
  }
  if (sides) line(points[last * 2], points[last * 2 + 1]);
}

// The stretches of an outline that may show, as [first point, last point, distance
// from the start]. Dashes need the distance to stay in place while the map moves.
export function stretches(ready, window) {
  const { points, boxes, last } = ready;
  if (!ready.lengths) {
    const lengths = (ready.lengths = new Float64Array(last + 1));
    for (let i = 1; i <= last; i++)
      lengths[i] = lengths[i - 1] + Math.hypot(points[i * 2] - points[i * 2 - 2], points[i * 2 + 1] - points[i * 2 - 1]);
  }
  const found = [];
  for (let i = 0; i * span < last; i++) {
    const b = i * 4;
    if (past(window, boxes[b], boxes[b + 1], boxes[b + 2], boxes[b + 3])) continue;
    const from = i * span,
      to = Math.min(last, from + span);
    if (found.at(-1)?.[1] === from) found.at(-1)[1] = to;
    else found.push([from, to, ready.lengths[from]]);
  }
  return found;
}
