import test from 'node:test';
import assert from 'node:assert/strict';
import { readProject, createProject } from '../src/project.js';
import { groups, record, reviewStatus, reviewSections, newReview, paths } from '../src/workflows.js';
import { geoFeatures, assess, point, readLayer, requestLayer, serviceLayer } from '../src/layers.js';
import { publicBounds, gridBounds, coverageWarning, services, portals } from '../src/catalog.js';
import { screeningLog, citeLayer } from '../src/evidence.js';
import { wordFile, compile } from '../src/documents.js';
import { readZipEntry } from '../src/zip.js';
import { generateShapefileZip, buildStoredZip } from '../src/shapefileWriter.js';

const ring = [
  [-122, 47],
  [-121.999, 47],
  [-121.999, 47.001],
  [-122, 47.001],
  [-122, 47],
];
const file = (name, content) => new File([content], name);
test('workflows isolate review notes, require a rationale and retain nonproject work', () => {
  const r = newReview();
  for (const path of Object.keys(paths)) {
    const ids = groups(r, path).flatMap(([, tasks]) => tasks.map((t) => t[0]));
    assert.equal(new Set(ids).size, ids.length);
  }
  const item = record(r, 'decision');
  item.status = 'ready';
  assert.equal(reviewStatus(r).done, 0);
  item.text = 'Permit authority';
  assert.equal(reviewStatus(r).done, 1);
  r.path = 'ce';
  assert.equal(record(r, 'decision').text, '');
  assert.ok(reviewStatus(r).outstanding.some(([id]) => id === 'circumstances'));
  r.path = 'sepa';
  assert.equal(groups(r)[2][1].length, 16);
  const count = reviewStatus(r).total;
  r.nonproject = true;
  assert.equal(reviewStatus(r).total, count + 7);
  record(r, 'd1').text = 'Future discharges';
  r.nonproject = false;
  assert.doesNotMatch(JSON.stringify(reviewSections(r)), /Future discharges/);
  r.nonproject = true;
  assert.match(JSON.stringify(reviewSections(r)), /Future discharges/);
});

test('old projects load, new ones retain review data, malformed data is rejected', () => {
  const old = createProject();
  delete old.review;
  delete old.searchMeters;
  const p = readProject(old);
  assert.equal(p.searchMeters, 0);
  p.review.path = 'eis';
  record(p.review, 'notice').owner = 'Lead';
  p.searchMeters = 345;
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(p))), p);
  assert.throws(() => readProject({ ...p, searchMeters: -2 }), /distance/);
  p.review.matrix.rows[0].pop();
  assert.throws(() => readProject(p), /review/);
});

test('EA and EIS share alternatives but keep their own responses in editable Word files', async () => {
  const p = createProject();
  record(p.review, 'decision', 'ea').text = 'Assessment only';
  record(p.review, 'decision', 'eis').text = 'Statement only';
  p.review.matrix.rows[0][2] = 'Trail <detour> & access';
  for (const kind of Object.keys(paths)) {
    p.doc.sections = [{ heading: 'Review', kind, text: '' }];
    const bytes = wordFile(compile(p, null, []), null, 1);
    const { text } = await readZipEntry(bytes, 'word/document.xml');
    assert.equal(text.includes('<w:tbl>'), kind === 'ea' || kind === 'eis');
    assert.equal(text.includes('Trail &lt;detour&gt; &amp; access'), ['ea', 'eis'].includes(kind));
    assert.equal(text.includes('Assessment only'), kind === 'ea');
    assert.equal(text.includes('Statement only'), kind === 'eis');
    assert.ok(text.includes('[Response pending]'));
  }
});

test('zipped shapefile round-trip, missing PRJ, quoted CSV and invalid coordinates', async () => {
  const { bytes } = generateShapefileZip({ name: 'Site', ringWgs84: ring });
  const shape = await readLayer(file('site.zip', bytes));
  assert.equal(shape.features.length, 1);
  assert.equal(shape.features[0].type, 'polygon');
  assert.ok(Math.abs(shape.features[0].polylines[0][0][0] + 122) < 1e-6);
  const bad = buildStoredZip([{ name: 'broken.shp', data: new Uint8Array(50) }]);
  await assert.rejects(readLayer(file('broken.zip', bad)), /\.prj/);
  const parsed = await readLayer(
    file('obs.csv', 'Name,Latitude,Longitude,Code\r\n"Dock, ""A""",47,-122,013\r\n'),
  );
  assert.equal(parsed.features[0].name, 'Dock, "A"');
  assert.equal(parsed.features[0].attributes.code, '013');
  assert.deepEqual(parsed.features[0].points, [[-122, 47]]);
  const long = await readLayer(file('long.csv', '\ufeffname,lat,long\n"A",47,-122\n'));
  assert.deepEqual(long.features[0].points, [[-122, 47]]);
  const sparse = geoFeatures({
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: 'No shape' }, geometry: null },
      { type: 'Feature', properties: { name: 'Well' }, geometry: { type: 'Point', coordinates: [-122, 47] } },
    ],
  });
  assert.deepEqual(sparse.map((f) => f.name), ['Well']);
  await assert.rejects(readLayer(file('empty.geojson', '{"type":"Feature","geometry":null}')), /No usable/);
  await assert.rejects(readLayer(file('bad.csv', 'lat,lon\n98,47')), /WGS 84/);
  await assert.rejects(readLayer(file('bad.csv', 'lat,lon\n47,')), /missing/);
});

test('proximity searches include crossing lines, exclude holes, and sort by closest distance', () => {
  const line = (y) =>
    geoFeatures({
      type: 'LineString',
      coordinates: [
        [-122.01, y],
        [-121.99, y],
      ],
    })[0];
  const box = (d) => [
    [-122 - d, 47 - d],
    [-121.999 + d, 47 - d],
    [-121.999 + d, 47.001 + d],
    [-122 - d, 47.001 + d],
    [-122 - d, 47 - d],
  ];
  const donut = geoFeatures({ type: 'Polygon', coordinates: [box(0.003), box(0.001)] })[0];
  const cross = line(47.0005),
    outside = line(47.0015),
    nearby = point([-122.0001, 47.0005], 'Near');
  const layers = [{ features: [outside, donut, cross, nearby], visible: false }];
  const [check] = assess(ring, layers, 60);
  assert.deepEqual(check.hits, [cross]);
  assert.deepEqual(
    check.near.map((r) => r.feature),
    [nearby, outside],
  );
  assert.ok(Math.abs(check.near[0].meters - 7.6) < 0.2);
  assert.ok(Math.abs(check.near[1].meters - 55.6) < 0.2);
  assert.equal(assess(ring, layers, 80)[0].near.length, 3);
  assert.equal(assess(ring, layers, 0)[0].near.length, 0);
});

test('all supplied portals have adapters, public requests use fixed cells and omit credentials', async (t) => {
  assert.deepEqual(
    new Set(
      Object.values(services)
        .map((s) => s[2])
        .filter((k) => k in portals),
    ),
    new Set(Object.keys(portals)),
  );
  const bounds = publicBounds('Snoqualmie');
  assert.deepEqual(bounds, [-121.86, 47.48, -121.76, 47.58]);
  assert.deepEqual(gridBounds('-1224', '476'), [-122.4, 47.6, -122.3, 47.7]);
  assert.throws(() => gridBounds(-1224.021, 476));
  assert.throws(() => publicBounds('unknown'));
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    assert.equal(new URL(url).searchParams.get('geometry'), bounds.join(','));
    return { ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) };
  });
  const layer = await requestLayer('cleanup', bounds);
  assert.equal(layer.kind, 'cleanup');
  assert.match(coverageWarning(layer, ring), /incomplete/);
  assert.equal(coverageWarning(layer, [[-121.85, 47.5]]), '');
  assert.match(coverageWarning(layer, [[-121.85, 47.5]], 1200), /incomplete/);
});

test('saved responses preserve provenance and refuse partial or projected data', async () => {
  const data = { type: 'FeatureCollection', features: [] };
  const l = serviceLayer('districts', publicBounds('Tacoma'), data, 'records.geojson');
  assert.match(l.source, /NPS.*records\.geojson/);
  assert.equal(l.kind, 'historic');
  await assert.rejects(
    readLayer(file('partial.json', JSON.stringify({ ...data, properties: { exceededTransferLimit: true } }))),
    /truncated/,
  );
  assert.throws(() => geoFeatures({ ...data, crs: { properties: { name: 'EPSG:3857' } } }), /Reproject/);
  assert.throws(() => geoFeatures({ error: { message: 'Service error' } }), /Service error/);
});

test('screening CSV escapes spreadsheet formulas and layer citations capture limitations', () => {
  const f = point([-122, 47], '=SUM(A1)');
  const p = createProject({
    searchMeters: 100,
    layers: [
      {
        name: 'Test',
        source: 'Inventory',
        bounds: publicBounds('Tacoma'),
        features: [f],
        notes: 'Check date',
      },
    ],
  });
  const result = { ringWgs84: ring };
  const log = screeningLog(p, result, [[f]], [[]]);
  assert.match(log, /"'=SUM\(A1\)"/);
  const citation = citeLayer(p, 0, result, [[f]], [[]]);
  assert.match(citation, /incomplete/);
  assert.match(citation, /Check date/);
});
