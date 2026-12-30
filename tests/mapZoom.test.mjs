import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

// The map on canvases that draw nothing. Reading a pixel takes `slow` ms on this clock,
// so at first about five tiles of a picture are drawn in each frame.
let clock = 0;
let slow = 1;
let frames = [];
const fakeCanvas = () => {
  const canvas = { width: 0, height: 0, style: {}, matches: () => false };
  const plain = { canvas, getImageData: () => (clock += slow), measureText: () => ({ width: 10 }), createPattern: () => ({}) };
  const pen = new Proxy(plain, { get: (o, k) => (k in o ? o[k] : () => {}), set: () => true });
  canvas.getContext = () => pen;
  return canvas;
};
globalThis.document = { createElement: fakeCanvas };
globalThis.requestAnimationFrame = (f) => frames.push(f);
mock.method(performance, 'now', () => clock);
mock.timers.enable({ apis: ['setTimeout'] });
const { MapCanvas } = await import('../src/mapCanvas.js');

const pass = (ms = 16) => {
  clock += ms;
  mock.timers.tick(ms);
  for (const f of frames.splice(0)) f(clock);
};
const rest = () => {
  for (let i = 0; i < 700; i++) pass();
};
// Short lines all over, except in a gap of `gap` pixels to each side of the middle.
function mapOf({ gap = 0 } = {}) {
  const map = new MapCanvas(fakeCanvas(), {}, true);
  Object.assign(map, { still: false, sharp: 1, base: 'grid', worldPx: 2 ** 20 });
  map._drawBlueprintGrid = map._drawHud = () => {};
  map.resize(900, 600);
  const at = (x, y) => map.toWgs84(x, y);
  const features = [];
  for (let x = -1500; x < 2400; x += 25)
    for (let y = -1000; y < 1600; y += 25)
      if (Math.abs(x - 450) > gap || Math.abs(y - 300) > gap) features.push({ type: 'line', name: '', points: [], polylines: [[at(x, y), at(x + 9, y + 9)]] });
  map.setOptions({ layers: [{ id: 'l', visible: true, features }] });
  rest();
  return map;
}
// How much of the map a finished picture covers.
const covered = (map) => Math.max(...[map._kept, map._edges()].map((pic) => (pic && !pic.tiles.length ? map._share(pic) : 0)));
const exact = (map) => map._kept && map._matches(map._kept, map) && !map._next;

test('a zoom draws a little in each frame and ends with the exact picture', () => {
  const map = mapOf();
  const first = map._kept;
  map._glide();
  map.glideZoom(1 / 1.4);
  pass();
  pass();
  assert.equal(map._kept, first, 'the picture on hand is stretched');
  assert.ok(map._next.tiles.length > 0 && map._next.tiles.length < map._next.count);
  assert.equal(covered(map), 1);
  rest();
  assert.ok(exact(map));
  assert.equal(frames.length, 0, 'a map at rest stops drawing');
});

test('a drag that carries on from a zoom out never runs out of picture', () => {
  const map = mapOf();
  for (let i = 0; i < 25; i++) {
    map._glide();
    map.zoomBy(0.98);
    pass();
  }
  let least = 1;
  for (let i = 0; i < 120; i++) {
    map._panBy(8, 2);
    map._glide();
    map.scheduleRender();
    pass();
    least = Math.min(least, covered(map));
  }
  assert.ok(least > 0.9, `${least}`);
  rest();
  assert.ok(exact(map));
});

test('zooming from a crowded map into a gap never draws the crowd in one go', () => {
  const map = mapOf({ gap: 330 });
  assert.ok(map.layerWork > 1500);
  let whole = 0;
  const paint = map._paintLayers;
  map._paintLayers = function (pen) {
    if (pen === map.ctx && map.zoomTo) whole++;
    return paint.call(map, pen);
  };
  map._glide();
  map.glideZoom(3);
  rest();
  assert.equal(whole, 0);
  assert.ok(map.layerWork < 1500);
});

test('the surroundings are ready again after every zoom out', () => {
  const map = mapOf();
  // The sharp picture is now ready only after the map has settled.
  slow = 5;
  for (let i = 0; i < 3; i++) {
    map._glide();
    map.glideZoom(1 / 1.5);
    rest();
    assert.equal(map._wide.tiles.length, 0);
    assert.ok(map._wide.worldPx / map.worldPx < 1.5);
  }
});

test('the sample map only looks for the images it has, however far out the view is', () => {
  globalThis.Image = class {};
  const map = new MapCanvas(fakeCanvas(), {}, true);
  map.base = 'sample';
  map.resize(900, 600);
  map.render();
  assert.equal(map.tileCache.size, 64);
  for (const entry of map.tileCache.values()) entry.loaded = true;
  let looked = 0;
  const get = map.tileCache.get;
  map.tileCache.get = function (key) {
    looked++;
    return get.call(this, key);
  };
  const look = (worldPx) => {
    looked = 0;
    Object.assign(map, { centerX: 2648 / 2 ** 14, centerY: 5728 / 2 ** 14, worldPx });
    map.render();
    return [looked, map.missing];
  };
  assert.deepEqual(look(1000), [16, true]);
  assert.deepEqual(look(200000), [16, true]);
  // Close in, the images cover the view.
  const [some, missing] = look(2 ** 22);
  assert.ok(some > 1 && some <= 16);
  assert.equal(missing, false);
});
