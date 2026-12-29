import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoGroup,
  countPieces,
  gapGroups,
  groupSets,
  leavePicked,
  GroupedSession,
  moveToGroup,
  pickInside,
  ringsAt,
  siteGaps,
  splitAtGaps,
} from '../src/groups.js';
import { assess, geoFeatures, point, readLayer } from '../src/layers.js';
import { screeningLog, summary } from '../src/evidence.js';
import { createProject, matches, readProject, selected } from '../src/project.js';
import { generateShapefileZip } from '../src/shapefileWriter.js';
import { originOf, services } from '../src/catalog.js';
import { products } from '../src/cells.js';

const params = { mode: 'concave', targetK: 12, bufferMeters: 15 };
const square = (x, y, d = 0.001) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]];
// Three sites a few kilometers apart. One imported feature spans two of them.
function sites() {
  const spread = {
    type: 'MultiPolygon',
    coordinates: [[square(-121.9, 47.6), square(-121.8997, 47.6003, 0.0003)], [square(-121.8, 47.5)]],
  };
  return [
    ...geoFeatures({ type: 'Feature', properties: { name: 'Parcels' }, geometry: spread }),
    point([-121.899, 47.602], 'North'),
    point([-121.801, 47.501], 'East'),
    point([-121.95, 47.45], 'South A'),
    point([-121.951, 47.451], 'South B'),
  ];
}
const outlines = (p) =>
  new GroupedSession(groupSets(p.groups, p.features).filter((s) => s.features.length)).compute(params);

test('automatic groups follow distance, split shared features and survive saving', () => {
  const features = sites();
  const next = autoGroup(features, () => true, 3);
  assert.deepEqual(next, autoGroup(features, () => true, 3));
  const names = groupSets(next.groups, next.features).map((s) => s.features.map((f) => f.name));
  assert.deepEqual(names, [['Parcels', 'North'], ['Parcels', 'East'], ['South A', 'South B']]);
  assert.equal(countPieces(next.features), countPieces(features));
  // Holes stay with their own polygon.
  assert.deepEqual(next.features.filter((f) => f.name === 'Parcels').map((f) => f.holes[0].length), [1, 0]);
  assert.throws(() => autoGroup(features, () => true, 7), /6 separate places/);

  const p = readProject(JSON.parse(JSON.stringify(createProject(next))));
  assert.equal(outlines(p).parts.length, 3);
  assert.throws(() => readProject({ ...p, groups: [p.groups[0], p.groups[0]] }), /Invalid site groups/);
});

test('manual groups separate picked features and one group means one outline', () => {
  const start = { features: sites(), groups: [] };
  const loop = [[-122, 47.4], [-121.9, 47.4], [-121.9, 47.5], [-122, 47.5]].map(([x, y]) => ({ x, y }));
  const picked = new Set(pickInside(start.features, () => true, (x, y) => ({ x, y }), loop));
  const split = moveToGroup(start, picked);
  assert.deepEqual(groupSets(split.groups, split.features).map((s) => countPieces(s.features)), [4, 2]);
  // A later import stays visible until someone places it.
  const later = groupSets(split.groups, [...split.features, point([-121.7, 47.7], 'New')]);
  assert.equal(later.at(-1).name, 'Ungrouped');

  const back = new Set(split.features.flatMap((f, i) => (f.group === split.group.id ? [i + ':0'] : [])));
  assert.deepEqual(moveToGroup(split, back, split.groups[0].id).groups, []);
  assert.throws(() => moveToGroup(start, new Set(['0:0', '0:1', '1:0', '2:0', '3:0', '4:0'])), /at least one/);
});

test('screening and exports use every outline and skip the land between them', async () => {
  const p = createProject(autoGroup(sites(), () => true, 3));
  const wide = geoFeatures({ type: 'LineString', coordinates: [[-121.9, 47.6005], [-121.8, 47.5005]] });
  p.layers = [
    { name: 'Creeks', source: 'Test', kind: 'river', visible: true, features: [...wide, point([-121.85, 47.55], 'Between')] },
  ];
  const result = outlines(p);
  assert.ok(result.verification.valid);
  assert.deepEqual(result.overlaps, []);
  const rows = assess(result.rings, p.layers, 0);
  result.where = rows.map((r) => r.where);
  const [hits, near] = [rows.map((r) => r.hits), rows.map((r) => r.near)];
  assert.deepEqual(hits[0], wide);
  assert.match(summary(p, 0, result, hits, near), /1 of 2 .*By group: Group 1 \(1\), Group 2 \(1\), Group 3 \(0\)\./);
  assert.match(screeningLog(p, result, hits, near), /"Group 1, Group 2"/);

  const parts = result.parts.map((r, i) => ({ name: p.groups[i].name, ringWgs84: r.ringWgs84, stats: r }));
  const { bytes } = generateShapefileZip({ name: 'Site', parts });
  const read = await readLayer(new File([bytes], 'site.zip'));
  assert.deepEqual(read.features.map((f) => f.name), ['Group 1', 'Group 2', 'Group 3']);
  assert.equal(read.features[2].polylines[0].length, parts[2].ringWgs84.length + 1);

  // Neighbors with a wide buffer share land, so the total must be flagged.
  const close = [point([-121.9, 47.6], 'A'), point([-121.8995, 47.6], 'B')];
  const sets = close.map((f, i) => ({ id: 'g' + i, features: [f] }));
  assert.deepEqual(new GroupedSession(sets).compute({ ...params, bufferMeters: 30 }).overlaps, [['g0', 'g1']]);
});

test('every download names its publisher and server', () => {
  for (const key of [...Object.keys(services), ...Object.keys(products)]) {
    const origin = originOf(key);
    assert.ok(origin.publisher && origin.about && origin.url.includes(origin.host), key);
  }
});

test('the widest gaps say where a site splits in two and in three', () => {
  const step = 0.001; // About 111 m of latitude.
  const line = [0, 1, 5, 7].map((n) => point([-121.9, 47.5 + n * step], 'P' + n));
  const { wide, next } = siteGaps(line, () => true);
  assert.ok(wide > 440 && wide < 450, `wide ${wide}`);
  assert.ok(next > 220 && next < 225, `next ${next}`);
  assert.equal(splitAtGaps(line, () => true, (wide + next) / 2).groups.length, 2);
  assert.equal(gapGroups(line, () => true, 1).length, 4);
  assert.throws(() => splitAtGaps(line, () => true, wide + 1), /No gap is that wide/);
  // Features that are left out do not count, and one place has no gap.
  assert.ok(Math.abs(siteGaps(line, (f) => f.name !== 'P7').next - 111) < 2);
  assert.deepEqual(siteGaps(line.slice(0, 1), () => true), { wide: 0, next: 0 });
  // Sites far apart are measured too.
  const far = [point([-121.9, 47.5], 'A'), point([-117.4, 47.6], 'B')];
  assert.ok(siteGaps(far, () => true).wide > 300000);
});

test('a feature left out by hand stays out of the outline after saving', () => {
  const p = createProject({ features: sites() });
  assert.ok(p.features.every((f) => selected(p, f)));
  p.features = p.features.map((f) => (f.name === 'North' ? { ...f, off: true } : f));
  const read = readProject(JSON.parse(JSON.stringify(p)));
  const north = read.features.find((f) => f.name === 'North');
  assert.equal(selected(read, north), false);
  // The filters still let it through, so it can be put back.
  assert.equal(matches(read, north), true);
  assert.equal(read.features.filter((f) => selected(read, f)).length, p.features.length - 1);
  const bad = structuredClone(p);
  bad.features[0].off = 'yes';
  assert.throws(() => readProject(bad), /Invalid project features/);
});

test('leaving out one picked piece keeps the rest of its feature', () => {
  const square = (x) => [
    [x, 47.5],
    [x + 0.001, 47.5],
    [x + 0.001, 47.501],
    [x, 47.501],
    [x, 47.5],
  ];
  const [parcels] = geoFeatures({
    type: 'Feature',
    properties: { name: 'Parcels' },
    geometry: { type: 'MultiPolygon', coordinates: [[square(-121.9)], [square(-121.89)], [square(-121.88)]] },
  });
  const other = point([-121.87, 47.5], 'Well');
  const next = leavePicked([parcels, other], new Set(['0:1']));
  assert.equal(next.length, 3);
  assert.deepEqual(next[0].polylines, [parcels.polylines[0], parcels.polylines[2]]);
  assert.deepEqual(next[1].polylines, [parcels.polylines[1]]);
  assert.deepEqual(
    next.map((f) => !!f.off),
    [false, true, false],
  );
  assert.equal(next[2], other);
  // Every piece picked leaves the feature whole.
  assert.deepEqual(leavePicked([parcels], new Set(['0:0', '0:1', '0:2'])), [{ ...parcels, off: true }]);
});

test('a spot on the map finds the smallest outline there, its line, or nothing', () => {
  const box = (x, y, d) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d]];
  const flat = (x, y) => ({ x, y });
  const rings = [box(0, 0, 100), box(20, 20, 30), box(200, 0, 100)];
  const holes = [[box(60, 60, 30)], [], undefined];
  const at = (x, y, edge) => ringsAt(rings, holes, flat, { x, y }, edge);
  assert.deepEqual(at(35, 35), [1, 0]);
  assert.deepEqual(at(10, 80), [0]);
  assert.deepEqual(at(150, 50), []);
  // Inside a hollow area is outside the group, but its line is not.
  assert.deepEqual(at(75, 75), []);
  assert.deepEqual(at(62, 75), [0]);
  // A few pixels off the line still counts, and with edge nothing else does.
  assert.deepEqual(at(305, 50), [2]);
  assert.deepEqual(at(305, 50, true), [2]);
  assert.deepEqual(at(250, 50, true), []);
});

test('the last group hands its style to the single outline', () => {
  const a = point([-121.9, 47.5], 'A'),
    b = point([-121.8, 47.5], 'B');
  const project = {
    features: [{ ...a, group: 'g1' }, { ...b, group: 'g2' }],
    groups: [
      { id: 'g1', name: 'North', style: { color: '#347ccb' } },
      { id: 'g2', name: 'South' },
    ],
    areaStyle: { line: 'dashed', color: '#111111' },
  };
  const next = moveToGroup(project, new Set(['1:0']), 'g1');
  assert.deepEqual(next.groups, []);
  assert.deepEqual(next.areaStyle, { line: 'dashed', color: '#347ccb' });
});
