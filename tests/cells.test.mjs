import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProject, readProject } from '../src/project.js';
import { gridBounds, publicBounds, coverageWarning, covers } from '../src/catalog.js';
import {
  fixedCell,
  cellAt,
  downloadTiles,
  mergeLayers,
  tileKeys,
  tileBox,
  removeCell,
  legacy,
  credit,
} from '../src/cells.js';
import { fitView, fillView, screen, usa, envelope } from '../src/overview.js';
import { compile } from '../src/documents.js';

const a = gridBounds(-1224, 476),
  b = gridBounds(-1223, 476),
  c = gridBounds(-1224, 477),
  d = gridBounds(-1223, 477);
const jpg = 'data:image/jpeg;base64,YQ==';
const request = (kind, boxes, current, signal = new AbortController().signal) =>
  downloadTiles(
    kind,
    boxes,
    current,
    signal,
    () => {},
    async () => jpg,
  );

test('offline geography and coordinate conversion work at the national and neighborhood scales', () => {
  const atlas = JSON.parse(readFileSync(new URL('../maps/overview.json', import.meta.url)));
  assert.ok(atlas.states.some(([name]) => name === 'Alaska'));
  assert.ok(atlas.places.some(([name]) => name === 'Seattle, WA'));
  assert.ok(atlas.places.some(([name]) => name === 'Honolulu, HI' || name === 'Urban Honolulu, HI'));
  const v = screen(fitView(usa, 850, 500), 850, 500);
  const ll = v.geo(...v.xy(-122.35, 47.62));
  assert.deepEqual(cellAt(...ll), a);
  for (const box of [
    a,
    b,
    publicBounds('Snoqualmie'),
    cellAt(-157.9, 21.3),
    cellAt(-149.8, 61.2),
    cellAt(-74, 40.71),
  ])
    assert.ok(fixedCell(box));
  assert.equal(fixedCell([-122.345, 47.123, -122.245, 47.223]), false);
  assert.throws(() => tileKeys([[-122, 47, -120, 48]]));
});

test('separate downloads keep the first cell, reuse shared tiles and reopen offline', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(
      url,
      /^https:\/\/basemap\.nationalmap\.gov\/arcgis\/rest\/services\/USGS(Topo|ImageryOnly)\/MapServer\/tile\/14\/\d+\/\d+$/,
    );
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    urls.push(url);
    return { ok: true, blob: async () => ({}) };
  });
  const first = await request('topo', [a]);
  const second = await request('topo', [b], first);
  assert.deepEqual(first.cells, [a]);
  assert.deepEqual(second.cells, [a, b]);
  assert.equal(urls.length, tileKeys([a, b]).size);
  assert.equal(urls.length, new Set(urls).size);
  assert.ok(urls.length < tileKeys([a]).size + tileKeys([b]).size);
  const again = await request('topo', [a, b], second);
  assert.deepEqual(again, second);
  assert.equal(urls.length, tileKeys([a, b]).size);
  const aerial = await request('aerial', [b, c]);
  const p = createProject({ base: 'topo', offline: { topo: second, aerial } });
  const count = urls.length;
  const restored = readProject(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(restored, p);
  assert.match(credit(restored), /USGS Topo.*2 cells/);
  assert.match(JSON.stringify(compile(restored, null, [])), /USGS Topo.*2 cells/);
  assert.equal(urls.length, count);
  const reduced = removeCell(second, a);
  assert.deepEqual(reduced.cells, [b]);
  assert.deepEqual(new Set(Object.keys(reduced.tiles)), tileKeys([b]));
  assert.deepEqual(second.cells, [a, b]);
  const broken = structuredClone(p);
  delete broken.offline.topo.tiles[Object.keys(second.tiles)[0]];
  assert.throws(() => readProject(broken), /offline/);
  const unsafe = structuredClone(p);
  unsafe.offline.topo.tiles[Object.keys(second.tiles)[0]] = 'https://example.org/image.jpg';
  assert.throws(() => readProject(unsafe), /embedded/);
});
test('abort or provider failure never corrupts existing imagery', async (t) => {
  const prev = {
    cells: [a],
    tiles: Object.fromEntries([...tileKeys([a])].map((k) => [k, jpg])),
    date: '2026-10-01',
  };
  const old = structuredClone(prev);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
  await assert.rejects(request('aerial', [b], prev), /unavailable/);
  await assert.rejects(request('aerial', [b], prev, AbortSignal.abort()), /abort/i);
  assert.deepEqual(prev, old);
  const raster = { bounds: a, src: jpg, source: 'USGSImageryOnly · USGS' };
  assert.deepEqual(legacy(readProject(createProject({ raster })), 'aerial'), raster);
});
test('an export can span a tile seam but not an uncovered area or interior hole', () => {
  const boxes = [a, b, c, d];
  const full = envelope(boxes);
  assert.ok(covers(boxes, full));
  assert.ok(!covers([a, b, c], full));
  const tiles = [...tileKeys(boxes)].map(tileBox);
  assert.ok(covers(tiles, full));
  const view = screen(fillView(full, 1050, 490), 1050, 490);
  assert.ok(covers(tiles, [...view.geo(0, 490), ...view.geo(1050, 0)]));
  assert.ok(coverageWarning({ cells: [a] }, [[-122.3, 47.65]], 100));
  assert.equal(coverageWarning({ cells: [a, b] }, [[-122.3, 47.65]], 100), '');
  const grid = Array.from({ length: 9 }, (_, i) => gridBounds(-1224 + (i % 3), 476 + Math.floor(i / 3)));
  assert.ok(
    !covers(
      grid.filter((_, i) => i !== 4),
      envelope(grid),
    ),
  );
});
test('multi-cell public layers preserve notes, provenance and distinct records', () => {
  const first = {
    service: 'cleanup',
    name: 'Field inventory',
    source: 'First',
    bounds: a,
    notes: 'Verify status',
    features: [{ attributes: { OBJECTID: 1 } }],
  };
  const next = {
    service: 'cleanup',
    source: 'Second',
    bounds: b,
    features: [{ attributes: { OBJECTID: 1 } }, { attributes: { OBJECTID: 2 } }],
  };
  const merged = mergeLayers(first, [next]);
  assert.equal(merged.features.length, 2);
  assert.deepEqual(merged.cells, [a, b]);
  assert.equal(merged.notes, first.notes);
  assert.match(merged.source, /First\nSecond/);
  assert.equal(merged.name, first.name);
});
