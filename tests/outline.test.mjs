import test from 'node:test';
import assert from 'node:assert/strict';
import { GroupedSession, groupSets, moveToGroup, outlineSettings, splitAtGaps } from '../src/groups.js';
import { assess, geoFeatures, readLayer } from '../src/layers.js';
import { outlineOnly } from '../src/contacts.js';
import { summary, screeningLog } from '../src/evidence.js';
import { createProject, readProject } from '../src/project.js';
import { sameBoundary } from '../src/history.js';
import { generateGeoJson, generateKml } from '../src/kmlWriter.js';
import { generateShapefileZip } from '../src/shapefileWriter.js';

// Coordinates in meters from an arbitrary point.
const at = ([x, y]) => [-120 + x / 74300, 48.18 + y / 111200];
const shape = (type, coordinates) => geoFeatures({ type, coordinates })[0];
const line = (...pts) => shape('LineString', pts.map(at));
const box = (x, y, w, h = w) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(at);
const area = (...rings) => shape('Polygon', rings);
const layer = (name, features, more) => ({ name, source: 'Test', kind: 'habitat', visible: true, features, ...more });

// A closed road loop with a side road inside it and a long spur outside.
const loop = [
  line([0, 0], [1000, 0], [1000, 800], [0, 800], [0, 0]),
  line([0, 400], [300, 400]),
  line([1000, 400], [2500, 420], [2600, 1500]),
];
function outline(p) {
  const sets = groupSets(p.groups, p.features);
  const session = new GroupedSession(sets);
  session.keepClear(p.layers.filter((l) => l.clear).flatMap((l) => l.features));
  const result = session.compute({}, Object.fromEntries(sets.map((s) => [s.id, outlineSettings(p, s.id)])));
  const checks = assess(result.rings, p.layers, 0, result.holes);
  result.where = checks.map((c) => c.where);
  result.inner = checks.map((c) => c.inner);
  const hits = checks.map((c) => c.hits);
  result.outlineOnly = outlineOnly(
    sets.map((s, i) => ({ ...s, buffer: result.parts[i].effectiveBufferMeters })),
    hits,
  );
  return { result, hits, near: hits.map(() => []) };
}
const start = (more) => createProject({ features: loop, buffer: 5, units: 'metric', vertices: 60, ...more });

test('hollow areas are left out of the outline, screening and every export', async () => {
  const p = start({ layers: [layer('Ponds', [area(box(600, 300, 100)), area(box(990, 100, 40))])] });
  const filled = outline(p);
  assert.equal(filled.hits[0].length, 2);
  // The pond in the middle is far from every road. The other one is crossed.
  assert.deepEqual([...filled.result.outlineOnly[0].keys()], [p.layers[0].features[0]]);
  assert.match(summary(p, 0, filled.result, filled.hits, filled.near), /1 of these is touched only by the drawn outline/);
  assert.match(screeningLog(p, filled.result, filled.hits, filled.near), /Touches the outline only/);

  p.hollows = true;
  const open = outline(p);
  const [part] = open.result.parts;
  assert.ok(open.result.verification.valid && open.result.verification.vertexCount <= 60);
  assert.equal(part.holesWgs84.length, 1);
  assert.ok(Math.abs(filled.result.areaSqMeters - open.result.areaSqMeters - 990 * 790) < 60000);
  assert.deepEqual(open.hits[0], [p.layers[0].features[1]]);
  assert.match(summary(p, 0, open.result, open.hits, open.near), /1 more lies inside hollow areas/);
  // Within the search distance it is listed once, as nearby.
  const near = [[{ feature: p.layers[0].features[0], meters: 100 }]];
  const text = summary({ ...p, searchMeters: 200 }, 0, open.result, open.hits, near);
  assert.match(text, /1 additional within 200.0 m, 1 inside hollow areas/);
  assert.doesNotMatch(text, /more lies/);
  // The side road inside the hollow keeps its cover.
  assert.equal(assess(open.result.rings, [layer('Road', [loop[1]])], 0, open.result.holes)[0].hits.length, 1);

  const parts = [{ name: 'Site', ringWgs84: part.ringWgs84, holesWgs84: part.holesWgs84, stats: part }];
  const files = [
    new File([generateShapefileZip({ name: 'Site', parts }).bytes], 'site.zip'),
    new File([generateGeoJson({ parts })], 'site.geojson'),
    new File([generateKml({ parts })], 'site.kml'),
  ];
  for (const file of files) {
    const [f] = (await readLayer(file)).features;
    assert.deepEqual(f.holes[0].map((r) => r.length), [part.holesWgs84[0].length + 1], file.name);
    assert.equal(f.polylines[0].length, part.ringWgs84.length + 1, file.name);
  }
});

test('an imported area is site land, except where it has its own hole', () => {
  const holes = (features) => outline(start({ features, hollows: true })).result.holes[0].length;
  assert.equal(holes([area(box(0, 0, 900))]), 0);
  assert.equal(holes([area(box(0, 0, 900), box(200, 200, 400).reverse())]), 1);
});

test('land around a hole in a parcel counts as project land', () => {
  const parcel = area(box(0, 0, 1000), box(300, 300, 400).reverse());
  const crossing = area(box(500, 500, 300, 50)); // starts in the hole, ends on the parcel
  const beside = area(box(302, 500, 20)); // in the hole, inside the 5 m buffer
  const middle = area(box(490, 490, 20));
  const [found] = outlineOnly([{ features: [parcel], buffer: 5 }], [[crossing, beside, middle]]);
  assert.deepEqual([...found.keys()], [middle]);
  assert.ok(Math.abs(found.get(middle) - 190) < 2);
});

test('the outline stays off chosen layers, and real contact still counts', () => {
  // A crooked line with habitat tucked into its bends.
  const zigzag = Array.from({ length: 41 }, (_, i) => [i * 100, i % 2 ? 120 : 0]);
  const tucked = Array.from({ length: 19 }, (_, i) => area(box(i * 200 + 190, 85, 20, 20)));
  const crossed = area(box(1040, 40, 20));
  const p = createProject({
    features: [line(...zigzag)],
    units: 'metric',
    buffer: 2,
    vertices: 24,
    layers: [layer('Habitat', [...tucked, crossed])],
  });
  const before = outline(p);
  assert.ok(before.result.outlineOnly[0].size > 5);
  p.layers[0].clear = true;
  const { clearVertices } = outline(p).result.parts[0];
  assert.ok(clearVertices > 24);
  p.vertices = clearVertices;
  const after = outline(p);
  assert.deepEqual(after.hits[0], [crossed]);
  assert.equal(after.result.outlineOnly[0].size, 0);
  assert.equal(after.result.parts[0].clearVertices, null);
  assert.ok(!sameBoundary(p, { ...p, layers: [{ ...p.layers[0], clear: false }] }));
});

test('gaps make groups, and each group can have its own settings', () => {
  const far = line([6000, 0], [6400, 50], [6300, 300]);
  const p = start({ features: [...loop, far, line([6310, 300], [6900, 700])] });
  Object.assign(p, splitAtGaps(p.features, () => true, 100));
  assert.deepEqual(groupSets(p.groups, p.features).map((s) => s.features.length), [3, 2]);
  assert.throws(() => splitAtGaps(p.features, () => true, 5000), /smaller gap/);
  p.groups[0] = { ...p.groups[0], vertices: 9, buffer: 20, hollows: true };
  const saved = readProject(JSON.parse(JSON.stringify(p)));
  const [first, second] = outline(saved).result.parts;
  assert.ok(first.verification.vertexCount <= 9 && second.verification.vertexCount > 9);
  assert.deepEqual([first, second].map((r) => r.effectiveBufferMeters), [20, 5]);
  assert.ok(first.verification.minClearance >= 19.9);
  assert.throws(() => readProject({ ...saved, groups: [{ ...p.groups[0], vertices: 2 }] }), /Invalid site groups/);
});

test('grouping keeps a building with its parcel, and a merged site keeps its buffer', () => {
  const parcel = area(box(0, 0, 1000), box(300, 300, 400).reverse());
  const sites = [parcel, area(box(100, 100, 20)), area(box(305, 500, 20)), area(box(490, 490, 20))];
  const { groups, features } = splitAtGaps(sites, () => true, 100);
  // Only the building in the middle of the hole is farther away than the gap.
  assert.deepEqual(groupSets(groups, features).map((s) => s.features.length), [3, 1]);
  groups[0] = { ...groups[0], buffer: 200, vertices: 40 };
  const { group, ...merged } = moveToGroup({ groups, features }, new Set(['3:0']), groups[0].id);
  assert.deepEqual([merged.groups, merged.buffer, merged.vertices], [[], 200, 40]);
  assert.equal(group.name, groups[0].name);
});

test('a large site gets a verified quick outline and a closer precise one', () => {
  // About 13,500 short wiggling segments over 20 km.
  const roads = Array.from({ length: 45 }, (_, r) =>
    line(...Array.from({ length: 301 }, (_, i) => (r ? [r * 650 + 6 * Math.sin(i), i * 12] : [i * 65, 5 * Math.sin(i)]))),
  );
  const session = new GroupedSession([{ id: '', features: roads }]);
  assert.ok(session.large);
  const params = { targetK: 1000, bufferMeters: 1.5 };
  const [quick, precise] = [true, false].map((quick) => session.compute({ ...params, quick }));
  for (const r of [quick, precise]) {
    assert.ok(r.verification.valid && r.verification.minClearance >= 1.48);
  }
  assert.ok(quick.slackMeters > 0 && precise.slackMeters === 0);
  assert.ok(precise.areaSqMeters < quick.areaSqMeters);
  // Screening may rely on the quick outline, so many groups must not loosen it.
  const split = new GroupedSession(Array.from({ length: 9 }, (_, i) => ({ id: 'g' + i, features: roads.slice(i * 5, i * 5 + 5) })));
  const [rough, close] = [true, false].map((quick) => split.compute({ ...params, quick }));
  assert.ok(rough.verification.valid && rough.areaSqMeters < 1.5 * close.areaSqMeters);
  // Changing settings again and again must not pile up results in memory.
  for (const bufferMeters of [2, 3, 4]) split.compute({ ...params, bufferMeters, quick: true });
  assert.ok(split.sessions.every(([, s]) => s._hierarchyCache.size <= 2));
  // Out of time, it still returns a verified outline and says it is coarse.
  const late = new GroupedSession([{ id: '', features: roads }]).compute({ ...params, deadline: 0 });
  assert.ok(late.coarse && late.verification.valid);
  // With time to spare, the same session tries again.
  const small = new GroupedSession([{ id: '', features: roads.slice(0, 3) }]);
  assert.ok(small.compute({ ...params, deadline: 0 }).coarse && !small.compute(params).coarse);
});
