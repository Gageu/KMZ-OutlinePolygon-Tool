import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { geoFeatures, screen, requestLayer } from '../src/layers.js';
import { parseKmlText } from '../src/kmlParser.js';
import { createProject, readProject } from '../src/project.js';
import { compile, readDocumentTemplate, wordFile } from '../src/documents.js';
import { checkTemplate } from '../src/templates.js';
import { example } from '../src/example.js';
import { OptimizerSession } from '../src/polygonOptimizer.js';
import {
  SpatialIndex,
  segmentToSegmentDistSq,
  pointToSegmentDistSq,
  isSimplePolygon,
  segmentsIntersectOrTouch,
} from '../src/geometry.js';

const rect = (a, b) => [
  [a, a],
  [b, a],
  [b, b],
  [a, b],
  [a, a],
];
const area = rect(1, 2);
const outer = rect(0, 3),
  hole = rect(0.5, 2.5);
const geo = (type, coordinates) => geoFeatures({ type, coordinates })[0];
test('screen both directions, contacts, crossing lines, holes and invisible layers', () => {
  const features = [
    geo('Point', [1.5, 1.5]),
    geo('LineString', [
      [0, 1.1],
      [3, 1.1],
    ]),
    geo('Polygon', [outer]),
    geo('Polygon', [outer, hole]),
    geo('Point', [1, 1]),
    geo('Polygon', [rect(1.1, 1.4)]),
    geo('MultiPolygon', [[rect(4, 5)], [rect(6, 7)]]),
    geo('MultiPoint', [
      [4, 5],
      [1.6, 1.3],
    ]),
  ];
  const [hits] = screen(area, [{ visible: false, features }]);
  assert.deepEqual(
    hits.map((f) => features.indexOf(f)),
    [0, 1, 2, 4, 5, 7],
  );
  assert.throws(() => geo('Point', [189999, 12999]));
  assert.throws(() => geo('Polygon', [[[1, 1]]]));
});
test('KML holes survive parsing and JSON project reload', () => {
  const ring = (p) => '<LinearRing><coordinates>' + p.join(' ') + '</coordinates></LinearRing>';
  const kml =
    '<kml><Placemark><Polygon><outerBoundaryIs>' +
    ring(outer) +
    '</outerBoundaryIs><innerBoundaryIs>' +
    ring(hole) +
    '</innerBoundaryIs></Polygon></Placemark></kml>';
  const { features } = parseKmlText(kml, 'test.kml');
  const p = createProject({
    layers: [{ name: 'Lake', source: 'test', kind: 'wetland', features }],
    base: 'topo',
  });
  const saved = readProject(JSON.parse(JSON.stringify(p)));
  assert.equal(saved.base, 'grid');
  assert.deepEqual(screen(area, saved.layers), [[]]);
  assert.throws(() => readProject({ ...p, view: [0, 0, 0] }));
  // A map dragged off the world must not make the saved project unreadable.
  assert.deepEqual(readProject({ ...p, view: [-2.45, 0.386, 256] }).view, [0, 0.386, 256]);
  assert.equal(readProject({ ...p, view: [0.1, 0.3, 256 * 2 ** 24] }).view[2], 256 * 2 ** 23);
});
test('the sample templates import cleanly', () => {
  const dir = new URL('../templates/', import.meta.url);
  const names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  assert.ok(names.length);
  for (const name of names) {
    const data = JSON.parse(readFileSync(new URL(name, dir)));
    if (data.format === 'review-document-template') {
      readDocumentTemplate(data);
      continue;
    }
    const { must, check, template } = checkTemplate(data);
    assert.deepEqual([must, check], [[], []], name);
    assert.equal(template.name, data.name);
  }
});
test('sample has two matched layers and produces an editable Word package with multiple figures', () => {
  const p = createProject({ ...example(), mode: 'convex', vertices: 9 });
  p.name = 'A&B <project>';
  const result = new OptimizerSession(p.features).compute({
    mode: p.mode,
    targetK: p.vertices,
    bufferMeters: p.buffer * 0.3048,
  });
  const hits = screen(result.ringWgs84, p.layers);
  assert.deepEqual(
    hits.map((a) => a.length),
    [1, 1, 0],
  );
  p.doc.sections.push({ kind: 'map', heading: 'Second map', text: 'See Figure {{figure:f1}}.', figure: 'f2' });
  const doc = compile(p, result, hits);
  assert.match(doc.sections[0].text, /A&B <project>/);
  const picture = { bytes: new Uint8Array([97]), ratio: 1.3 };
  const zip = wordFile(doc, { f1: picture, f2: { ...picture, ratio: 0.8 } });
  const contents = new TextDecoder().decode(zip);
  assert.match(contents, /word\/media\/image2.png/);
  assert.match(contents, /A&amp;B &lt;project&gt;/);
  assert.match(contents, /r:embed="rId2"/);
  assert.match(contents, /See Figure 1\./);
});
test('clearance and polygon sweep agree with brute force', () => {
  let seed = 97;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pt = () => ({ x: rand() * 20, y: rand() * 20 });
  const pts = Array.from({ length: 160 }, pt);
  const segs = pts.slice(0, 50).map((a) => [a, { x: a.x + rand(), y: a.y + rand() }]);
  const grid = new SpatialIndex(segs, pts);
  for (let k = 0; k < 400; k++) {
    const a = pt(),
      b = { x: a.x + rand() * 4, y: a.y + rand() * 4 },
      r = rand();
    const expect =
      pts.every((p) => pointToSegmentDistSq(p, a, b) >= r * r) &&
      segs.every(([c, d]) => segmentToSegmentDistSq(a, b, c, d) >= r * r);
    assert.equal(grid.isSegmentClear(a, b, r), expect);
    const poly = Array.from({ length: 3 + (k % 11) }, pt);
    const len = poly.length;
    const simple = !poly.some((a, i) =>
      poly.some(
        (b, j) =>
          j >= i + 2 &&
          !(i === 0 && j === len - 1) &&
          segmentsIntersectOrTouch(a, poly[(i + 1) % len], b, poly[(j + 1) % len], 1e-9),
      ),
    );
    assert.equal(isSimplePolygon(poly), simple);
  }
});
test('government imports reject truncated responses and send only the extent', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('geometry'), '1,2,3,4');
    return { ok: true, json: async () => ({ exceededTransferLimit: true }) };
  });
  await assert.rejects(requestLayer('wetland', [[1, 2, 3, 4]]), /truncated/);
});
