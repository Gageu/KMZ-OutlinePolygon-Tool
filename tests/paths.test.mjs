import test from 'node:test';
import assert from 'node:assert/strict';
import { joined, makePath, nowhere, outside, stretches, walk } from '../src/paths.js';

// A closed, wandering outline that leaves the window on every side and comes back.
function wander(n = 6000) {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const xy = new Float64Array(n * 2);
  for (let i = 0; i < n - 1; i++) {
    const a = (i / n) * Math.PI * 14;
    const r = 0.02 + 0.3 * Math.abs(Math.sin(i / 700)) + rnd() * 0.004;
    xy[i * 2] = 0.5 + r * Math.cos(a);
    xy[i * 2 + 1] = 0.5 + r * Math.sin(a);
  }
  [xy[n * 2 - 2], xy[n * 2 - 1]] = xy;
  return xy;
}
const window = [0.45, 0.46, 0.56, 0.55];
const traced = (path, scale, win) => {
  const ready = path.at(scale);
  const out = [[ready.points[0], ready.points[1]]];
  walk(ready, win, (x, y) => out.push([x, y]));
  return out;
};
const inside = (ring, x, y) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) odd = !odd;
  }
  return odd;
};
const everywhere = [-1, -1, 2, 2];

test('a cut outline encloses the same ground inside the window', () => {
  const path = makePath(wander());
  const whole = traced(path, 2 ** 22, everywhere);
  const cut = traced(path, 2 ** 22, window);
  assert.equal(whole.length, 6000);
  assert.ok(cut.length < whole.length / 2, `${cut.length} points`);
  let filled = 0;
  for (let i = 0; i < 60; i++)
    for (let j = 0; j < 60; j++) {
      const x = window[0] + ((i + 0.5) / 60) * (window[2] - window[0]);
      const y = window[1] + ((j + 0.5) / 60) * (window[3] - window[1]);
      filled += inside(whole, x, y);
      assert.equal(inside(cut, x, y), inside(whole, x, y));
    }
  assert.ok(filled > 100 && filled < 3500, 'the window holds both ground and hollows');
});

test('every line that reaches the window is kept, and no other line enters it', () => {
  const path = makePath(wander());
  const lines = (list) => list.slice(1).map((c, i) => [...list[i], ...c]);
  const near = ([a, b, c, d]) => !outside(window, [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]);
  const wanted = lines(traced(path, 2 ** 22, everywhere)).filter(near).map(String);
  const kept = lines(traced(path, 2 ** 22, window)).filter(near).map(String);
  assert.ok(wanted.length > 50);
  assert.deepEqual(kept, wanted);
});

test('an outline keeps its first and last point at any scale', () => {
  const xy = wander(500);
  const path = makePath(xy);
  for (const scale of [1, 300, 2 ** 14, 2 ** 23]) {
    const { points } = path.at(scale);
    assert.deepEqual([...points.slice(0, 2), ...points.slice(-2)], [...xy.slice(0, 2), ...xy.slice(-2)]);
  }
  assert.ok(path.at(1).points.length < xy.length / 4);
  assert.equal(path.at(2 ** 23).points, xy);
});

test('the stretches for dashes cover what shows and know how far along they are', () => {
  const path = makePath(wander());
  const ready = path.at(2 ** 22);
  const found = stretches(ready, window);
  assert.ok(found.length > 1);
  let seen = 0;
  for (const [from, to, before] of found) {
    assert.ok(from >= seen && to > from);
    seen = to + 1;
    let length = 0;
    for (let i = 1; i <= from; i++)
      length += Math.hypot(ready.points[i * 2] - ready.points[i * 2 - 2], ready.points[i * 2 + 1] - ready.points[i * 2 - 1]);
    assert.ok(Math.abs(length - before) < 1e-9);
  }
  assert.deepEqual(stretches(ready, everywhere).map(([a, b]) => [a, b]), [[0, 5999]]);
});

test('empty, single and repeated points draw without errors', () => {
  assert.ok(outside(everywhere, makePath(new Float64Array(0)).box));
  assert.equal(traced(makePath(Float64Array.of(0.5, 0.5)), 1000, everywhere).length, 1);
  assert.equal(traced(makePath(Float64Array.of(0.5, 0.5, 0.5, 0.5, 0.5, 0.5)), 1000, everywhere).length, 2);
  assert.deepEqual(joined(nowhere(), [1, 2, 3, 4]), [1, 2, 3, 4]);
});
