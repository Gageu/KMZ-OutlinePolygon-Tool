import test from 'node:test';
import assert from 'node:assert/strict';
import { gridBounds, outlineOf, recordField, rectanglesOf } from '../src/catalog.js';
import { mergeLayers } from '../src/cells.js';
import { queryURL, requestLayer } from '../src/layers.js';
import { pointInPolygon } from '../src/geometry.js';

const cell = (x, y) => gridBounds(-1220 + x, 470 + y);
const paramsOf = (url) => new URL(url).searchParams;

// A stand-in service. Each record is [number, west, south, east, north] and comes back in
// full when it touches the ground asked for, two at a time.
function service(t, records, change = (page) => page) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const q = paramsOf(url);
    calls.push(q);
    const inside = ([, w, s, e, n]) => {
      if (q.get('geometryType') === 'esriGeometryEnvelope') {
        const [a, b, c, d] = q.get('geometry').split(',').map(Number);
        return w < c && e > a && s < d && n > b;
      }
      const rings = JSON.parse(q.get('geometry')).rings.map((r) => r.map(([x, y]) => ({ x, y })));
      // Look at the middle of every cell that the record reaches into.
      for (let x = Math.floor(w * 10) / 10 + 0.05; x - 0.05 < e; x += 0.1)
        for (let y = Math.floor(s * 10) / 10 + 0.05; y - 0.05 < n; y += 0.1)
          if (rings.filter((r) => pointInPolygon({ x, y }, r) !== 'outside').length % 2) return true;
      return false;
    };
    const where = q.get('where') || '';
    const at = +(q.get('resultOffset') || 0);
    const without = (where.match(/IN \((.*)\)/)?.[1] || '').split(',').map(Number);
    const found = records.filter((r) => inside(r) && !without.includes(r[0]));
    const page = {
      type: 'FeatureCollection',
      features: found.slice(at, at + 2).map(([id, w, s, e, n]) => ({
        type: 'Feature',
        properties: { [q.get('orderByFields')]: id },
        geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
      })),
      ...(at + 2 < found.length && { properties: { exceededTransferLimit: true } }),
    };
    return { ok: true, status: 200, json: async () => change(page, calls.length, q) };
  });
  return calls;
}
const ids = (layer) => layer.features.map((f) => f.attributes[recordField(layer.service)]);
// A habitat that covers every cell, and one small area in each of three cells.
const habitat = [
  [7, -122, 47, -121, 48],
  [8, -121.99, 47.01, -121.96, 47.04],
  [9, -121.89, 47.01, -121.86, 47.04],
  [10, -121.89, 47.11, -121.86, 47.14],
];

test('cells picked together are one request, and a feature across them comes once', async (t) => {
  const calls = service(t, habitat);
  const square = await requestLayer('habitat', [cell(0, 0), cell(1, 0)]);
  assert.deepEqual(ids(square), [7, 8, 9]);
  assert.deepEqual(square.cells, [cell(0, 0), cell(1, 0)]);
  // The second call is the next page.
  assert.equal(calls.length, 2);
  assert.equal(calls[0].get('geometry'), '-122,47,-121.8,47.1');
  const corner = await requestLayer('habitat', [cell(0, 0), cell(1, 0), cell(1, 1)]);
  assert.deepEqual(ids(corner), [7, 8, 9, 10]);
  assert.equal(calls.length, 5);
  assert.equal(calls[2].get('geometryType'), 'esriGeometryPolygon');
});

test('a later download skips records on hand, but only those from this session', async (t) => {
  const calls = service(t, habitat);
  const first = await requestLayer('habitat', [cell(0, 0)]);
  const next = await requestLayer('habitat', [cell(1, 0)], { have: first.features });
  // Record 8 lies outside the new cell, so there is no need to name it.
  assert.equal(calls.at(-1).get('where'), 'OBJECTID NOT IN (7)');
  assert.deepEqual(ids(next), [9]);
  const both = mergeLayers(first, [next]);
  assert.deepEqual(ids(both), [7, 8, 9]);
  assert.deepEqual(both.cells, [cell(0, 0), cell(1, 0)]);
  // A saved project can hold numbers that the provider has given to other records since.
  await requestLayer('habitat', [cell(1, 0)], { have: JSON.parse(JSON.stringify(first.features)) });
  assert.equal(calls.at(-1).get('where'), null);
});

test('the list of records to skip never makes an address too long', async (t) => {
  const many = Array.from({ length: 900 }, (_, i) => [1000000 + i, -122, 47, -121.8, 47.1]);
  let pages = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.ok(url.length <= 2000, String(url.length));
    pages++;
    const features = many.map(([id]) => ({ type: 'Feature', properties: { OBJECTID: id }, geometry: { type: 'LineString', coordinates: [[-122, 47], [-121.8, 47.1]] } }));
    return { ok: true, json: async () => ({ type: 'FeatureCollection', features }) };
  });
  const first = await requestLayer('habitat', [cell(0, 0)]);
  // Twelve cells that only meet at corners have the longest outline.
  const apart = Array.from({ length: 12 }, (_, i) => cell(i, i));
  await requestLayer('habitat', apart, { have: first.features });
  await requestLayer('habitat', [cell(1, 0)], { have: first.features });
  assert.equal(pages, 3);
});

test('a download that stopped halfway goes on from there', async (t) => {
  let down = true;
  const calls = service(t, habitat, (page, n) => {
    if (n === 2 && down) throw TypeError('Failed to fetch');
    return page;
  });
  const pages = new Map(),
    counts = [];
  const boxes = [cell(0, 0), cell(1, 0)];
  const ask = () => requestLayer('habitat', boxes, { pages, progress: (n) => counts.push(n) });
  await assert.rejects(ask(), /did not respond.*Wait a few minutes/);
  down = false;
  assert.deepEqual(ids(await ask()), [7, 8, 9]);
  // The first page was not asked for again.
  assert.deepEqual(calls.map((q) => q.get('resultOffset')), [null, '1', '1']);
  assert.deepEqual(counts, [2, 2]);
});

test('a record removed between two tries starts the download over', async (t) => {
  const records = [...habitat];
  let down = true;
  service(t, records, (page, n) => {
    if (n === 2 && down) throw TypeError('Failed to fetch');
    return page;
  });
  const pages = new Map(),
    boxes = [cell(0, 0), cell(1, 0), cell(1, 1)];
  await assert.rejects(requestLayer('habitat', boxes, { pages }), /did not respond/);
  down = false;
  records.shift();
  await assert.rejects(requestLayer('habitat', boxes, { pages }), /changed during/);
  assert.deepEqual(ids(await requestLayer('habitat', boxes, { pages })), [8, 9, 10]);
});

test('answers that do not fit together are dropped, so another try can work', async (t) => {
  let odd = true;
  const calls = service(t, habitat, (page, n) => (n === 2 && odd ? { ...page, features: [...page.features, ...page.features] } : page));
  const pages = new Map(),
    boxes = [cell(0, 0), cell(1, 0)];
  await assert.rejects(requestLayer('habitat', boxes, { pages }), /changed during/);
  assert.equal(pages.size, 0);
  odd = false;
  assert.deepEqual(ids(await requestLayer('habitat', boxes, { pages })), [7, 8, 9]);
  assert.equal(calls.length, 4);
});

test('a record with the number of an older, different one is kept', () => {
  const river = (id, x) => ({ type: 'line', attributes: { objectid: id }, points: [], polylines: [[[x, 47], [x, 48]]] });
  const saved = { service: 'river', name: 'Rivers', source: 'a', cells: [cell(0, 0)], features: [river(7, -122)] };
  const next = { service: 'river', name: 'Rivers', source: 'b', cells: [cell(1, 0)], features: [river(7, -121.9), river(8, -121.8)] };
  assert.equal(mergeLayers(saved, [next]).features.length, 3);
  assert.equal(mergeLayers(saved, [{ ...next, features: [river(7, -122)] }]).features.length, 1);
});

test('an agency server only gets plain rectangles and page numbers', async (t) => {
  const calls = service(t, habitat);
  const boxes = [cell(0, 0), cell(1, 0), cell(1, 1)];
  const layer = await requestLayer('wetland', boxes);
  assert.deepEqual(ids(layer).sort((a, b) => a - b), [7, 8, 9, 10]);
  assert.deepEqual(layer.cells, boxes);
  await requestLayer('wetland', [cell(0, 1)], { have: layer.features });
  assert.ok(calls.every((q) => q.get('geometryType') === 'esriGeometryEnvelope' && !q.get('where')));
  assert.deepEqual([...new Set(calls.map((q) => q.get('geometry')))], ['-122,47,-121.8,47.1', cell(1, 1).join(), cell(0, 1).join()]);
});

test('rectangles cover every chosen cell once and nothing else', () => {
  let seed = 11;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 1000; round++) {
    const picked = new Map();
    for (let i = 0; i <= random(12); i++) {
      const [x, y] = [random(4), random(4)];
      picked.set(x + ',' + y, cell(x, y));
    }
    const groups = rectanglesOf([...picked.values()]);
    assert.equal(groups.flat().length, picked.size);
    assert.equal(new Set(groups.flat().map(String)).size, picked.size);
    for (const g of groups) {
      const wide = Math.max(...g.map((b) => b[2])) - Math.min(...g.map((b) => b[0]));
      const high = Math.max(...g.map((b) => b[3])) - Math.min(...g.map((b) => b[1]));
      assert.ok(Math.abs(wide * high - g.length / 100) < 1e-9, 'a group has a gap');
    }
  }
  assert.equal(rectanglesOf([cell(0, 0), cell(1, 1), cell(1, 0), cell(0, 1)]).length, 1);
});

test('a provider that limits downloads says so', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 429 }));
  await assert.rejects(requestLayer('wetland', [cell(0, 0)]), /limiting downloads/);
});

test('each service is asked for records in the order of its own field', () => {
  assert.equal(recordField('wilderness'), 'OBJECTID_1');
  assert.equal(recordField('river'), 'objectid');
  assert.equal(recordField('wetland'), 'OBJECTID');
  assert.equal(paramsOf(queryURL('wetland', [cell(0, 0)])).get('geometry'), cell(0, 0).join());
});

test('the outline of any choice of cells covers exactly those cells', () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const area = (ring) => ring.slice(1).reduce((sum, [x, y], i) => sum + (x - ring[i][0]) * (y + ring[i][1]), 0) / 2;
  for (let round = 0; round < 3000; round++) {
    const picked = new Map();
    for (let i = 0; i <= random(12); i++) {
      const [x, y] = [random(5), random(5)];
      picked.set(x + ',' + y, cell(x, y));
    }
    const rings = outlineOf([...picked.values()]);
    for (const ring of rings) {
      assert.deepEqual(ring[0], ring.at(-1));
      assert.equal(new Set(ring.slice(1).map(String)).size, ring.length - 1, 'a ring meets itself');
    }
    // Outer rings add ground and holes take it away.
    assert.ok(Math.abs(rings.reduce((sum, r) => sum + area(r), 0) - picked.size / 100) < 1e-9);
    for (let x = 0; x < 5; x++)
      for (let y = 0; y < 5; y++) {
        const [w, s] = cell(x, y);
        const at = { x: w + 0.05, y: s + 0.05 };
        const inside = rings.filter((r) => pointInPolygon(at, r.map(([a, b]) => ({ x: a, y: b }))) !== 'outside').length % 2;
        assert.equal(!!inside, picked.has(x + ',' + y));
      }
  }
  // A preset area can overlap cells of the grid.
  const [ring, ...rest] = outlineOf([[0, 0, 2, 2], [1, 1, 3, 3]]);
  assert.equal(rest.length, 0);
  assert.equal(area(ring), 7);
});
