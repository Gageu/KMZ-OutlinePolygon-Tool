import test from 'node:test';
import assert from 'node:assert/strict';
import { byFolder, byKind, byName, clearKindStyles, keepsField, fieldLabel, fieldOf, kindFields, kindsOf, kindStyles, screened, setFilter, setKindStyle, skipped, validateFilter, validateKindStyles } from '../src/layerKinds.js';
import { drawnLayer, extentBeyond, trimZone } from '../src/layerTrim.js';
import { assess, layerLook, layerSample, leftOut, looksOf } from '../src/layers.js';
import { summary, screeningLog } from '../src/evidence.js';
import { clearLayers, copyProject } from '../src/history.js';
import { dataBehind, dataChanged } from '../src/figures.js';
import { colorKinds } from '../src/symbols.js';
import { styleId } from '../src/layerPanel.js';
import { createProject, readProject } from '../src/project.js';
import { legendEntries } from '../src/sheet.js';
import { compile } from '../src/documents.js';

const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
const shape = (type, ring, attributes = {}) => ({
  name: type,
  type: 'polygon',
  visible: true,
  folderId: 'Root',
  points: [],
  polylines: [ring],
  holes: [[]],
  attributes: { OBJECTID: Math.round(ring[0][0] * 1e6), WETLAND_TYPE: type, ACRES: 1.25, ...attributes },
  vertexCount: ring.length,
});
const site = (x, y) => ({ name: 'Site', type: 'point', visible: true, folderId: 'Root', points: [[x, y]], polylines: [], vertexCount: 1 });
// At this latitude 0.01 degrees is about 750 m east and 1,110 m north.
const ring = box(-121.82, 47.52, 0.02, 0.02);
const emergent = shape('Freshwater Emergent Wetland', box(-121.815, 47.525, 0.004, 0.004));
const shrub = shape('Freshwater Forested/Shrub Wetland', box(-121.81, 47.53, 0.004, 0.004));
const distant = shape('Freshwater Emergent Wetland', box(-121.5, 47.9, 0.01, 0.01));
// Starts inside the review area and ends a long way off.
const river = shape('Riverine', box(-121.805, 47.522, 0.5, 0.001));
const wetlands = (filter) => ({
  id: 'l1',
  name: 'NWI wetlands',
  source: 'USFWS',
  kind: 'wetland',
  visible: true,
  features: [emergent, shrub, distant, river],
  ...(filter && { filter }),
});
const project = (layer) =>
  createProject({ features: [site(-121.82, 47.52), site(-121.8, 47.54)], layers: [layer], groups: [], buffer: 0, units: 'metric' });

test('kinds come from the attribute that sorts features, not from record numbers or sizes', () => {
  const l = wetlands();
  assert.deepEqual(kindFields(l.features), ['WETLAND_TYPE']);
  assert.equal(fieldLabel('WETLAND_TYPE'), 'Wetland type');
  assert.deepEqual(kindsOf(l).map((k) => [k.value, k.features.length]), [
    ['Freshwater Emergent Wetland', 2],
    ['Freshwater Forested/Shrub Wetland', 1],
    ['Riverine', 1],
  ]);
  // Without attributes, names and folders tell features apart.
  const plain = [site(0, 0), { ...site(1, 1), name: 'Well', folderId: 'Wells' }];
  assert.deepEqual(kindFields(plain), [byFolder, byName]);
  assert.deepEqual(kindFields([site(0, 0), site(1, 1)]), []);
  // Hundreds of different values are labels, not kinds.
  const many = Array.from({ length: 60 }, (_, i) => ({ ...site(0, i / 10), attributes: { UNIT_TYPE: 'Unit ' + i } }));
  assert.deepEqual(kindFields(many), []);
});

test('hiding a kind changes the map but not screening', () => {
  const l = wetlands();
  setFilter(l, { by: fieldOf(l), off: ['Riverine'] });
  assert.deepEqual(drawnLayer(l, project(l), [], null).features, [emergent, shrub, distant]);
  assert.equal(screened(l), l);
  assert.equal(assess([ring], [screened(l)], 0)[0].hits.length, 3);
  assert.equal(leftOut(l), '');
});

test('leaving hidden kinds out of screening is said in every report', () => {
  const l = wetlands({ by: 'WETLAND_TYPE', off: ['Riverine', 'Freshwater Forested/Shrub Wetland'], skip: true });
  const p = project(l);
  const [{ hits, near }] = assess([ring], [screened(l)], 0);
  assert.deepEqual(hits, [emergent]);
  const result = { rings: [ring] };
  const text = '2 features were left out of screening by choice (Wetland type: Freshwater Forested/Shrub Wetland, Riverine).';
  assert.equal(skipped(l), text);
  assert.ok(summary(p, 0, result, [hits], [near]).startsWith('1 of 2 features touch or overlap'));
  assert.ok(summary(p, 0, result, [hits], [near]).includes(text));
  assert.ok(screeningLog(p, result, [hits], [near]).includes(text));
  // With everything left out, a report must not read as a clear result.
  setFilter(l, { off: ['Riverine', 'Freshwater Forested/Shrub Wetland', 'Freshwater Emergent Wetland'] });
  assert.match(summary(p, 0, result, [[]], [[]]), /^No features of this layer were screened\./);
  assert.ok(!screeningLog(p, result, [[]], [[]]).includes('No mapped match'));
});

test('a trimmed layer keeps what is near the site and never changes screening', () => {
  const l = wetlands({ within: 1000 });
  const p = project(l);
  const { features, clip } = drawnLayer(l, p, p.features, null);
  assert.deepEqual(features, [emergent, shrub, river]);
  assert.equal(clip.length, 1);
  // The edge is 1 km from the northernmost site point, to within the corners of its arc.
  const top = Math.max(...clip[0].map((c) => c[1]));
  assert.ok(Math.abs((top - 47.54) * 111190 - 1000) < 15, `edge at ${(top - 47.54) * 111190} m`);
  assert.equal(screened(l), l);
  assert.equal(l.features.length, 4);
  // Drawing again gives the same lists, so the map can keep what it worked out.
  assert.equal(drawnLayer(l, p, p.features, null).features, features);
  // There is nothing to measure from without a site.
  assert.equal(drawnLayer(l, p, [], null), l);
  assert.ok(extentBeyond(l, p.features) > 30000);
});

test('each site group is trimmed on its own, and an outline past the site moves the edge out', () => {
  const far = { ...site(-121.2, 47.52), group: 'b' };
  const p = { ...project(wetlands()), groups: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
  const near = { ...site(-121.82, 47.52), group: 'a' };
  const zone = trimZone(p, [near, far], null, 500);
  assert.equal(zone.length, 2);
  assert.ok(zone.every((r) => Math.max(...r.map((c) => c[0])) - Math.min(...r.map((c) => c[0])) < 0.02));
  const wide = trimZone(p, [near, far], { parts: [{ id: 'a', ringWgs84: ring }] }, 500);
  assert.ok(Math.max(...wide[0].map((c) => c[1])) > 47.54);
});

test('a filter is saved, checked, undone and noticed by figures', () => {
  const l = wetlands();
  const p = project(l);
  const before = dataBehind(p);
  const copy = copyProject(p);
  setFilter(p.layers[0], { by: 'WETLAND_TYPE', off: ['Riverine'], within: 1000 });
  assert.equal(copy.layers[0].filter, undefined);
  assert.ok(dataChanged({ view: [0, 0, 1, 1], show: { layers: ['l1'] } }, before, dataBehind(p)));
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(p))).layers[0].filter, { by: 'WETLAND_TYPE', off: ['Riverine'], within: 1000 });
  setFilter(p.layers[0], { off: undefined, within: undefined, by: undefined });
  assert.equal('filter' in p.layers[0], false);
  for (const bad of [null, [], { within: 0 }, { within: 1e9 }, { off: ['a'] }, { by: 'a', off: [] }, { by: 'a', off: [1] }, { skip: 'yes' }])
    assert.throws(() => validateFilter(bad), /Invalid layer filter/);
});

test('a figure is marked as changed only when its drawing changed', () => {
  const p = project(wetlands({ within: 1000 }));
  const f = { view: [0, 0, 1, 1], show: { layers: ['l1'] } };
  const before = dataBehind(p);
  setFilter(p.layers[0], { by: 'ACRES', skip: true });
  assert.equal(dataChanged(f, before, dataBehind(p)), false);
  // The edge moves with the site, also on a figure that does not show the site.
  p.buffer = 300;
  assert.equal(dataChanged(f, before, dataBehind(p)), true);
});

test('the legend lists what is drawn', () => {
  const well = { ...site(-121.81, 47.53), attributes: { WETLAND_TYPE: 'Well' } };
  const l = { ...wetlands({ by: 'WETLAND_TYPE', off: ['Riverine', 'Freshwater Forested/Shrub Wetland', 'Freshwater Emergent Wetland'] }) };
  l.features = [...l.features, well];
  const p = project(l);
  const entries = () => legendEntries(p, { layers: [l] }, { included: p.features, excluded: [], result: null });
  assert.equal(entries()[0][1], 'point');
  l.filter = { ...l.filter, off: [...l.filter.off, 'Well'] };
  assert.deepEqual(entries(), []);
});

test('a document does not say that everything was screened when it was not', () => {
  const p = project(wetlands({ by: 'WETLAND_TYPE', off: ['Riverine'] }));
  p.doc.sections = [{ heading: 'Results', kind: 'results', text: '' }];
  const result = { rings: [ring], parts: [{ rings: [ring] }], overlaps: [], effectiveBufferMeters: 0 };
  const text = () => JSON.stringify(compile(p, result, [[]], [[]]));
  assert.match(text(), /including hidden layers\. A map match/);
  setFilter(p.layers[0], { skip: true });
  assert.match(text(), /except the features that the results name as left out/);
});

test('a kind can have a look of its own, on the map and in the legend', () => {
  const l = wetlands();
  const p = project(l);
  const legend = () => legendEntries(p, { layers: [l] }, { included: p.features, excluded: [], result: null }).map(([name, , look]) => [name, look.color, look.line]);
  const plain = layerLook(l);
  assert.deepEqual(legend(), [['NWI wetlands', plain.color, 'solid']]);
  setKindStyle(l, 'Riverine', { color: '#347ccb' });
  const look = looksOf(l);
  assert.equal(look(river).color, '#347ccb');
  assert.equal(look(river).fill, plain.fill);
  // The canvas draws neighbors with the same look together, so it must be one object.
  assert.equal(look(emergent), look(shrub));
  assert.deepEqual(legend(), [
    ['NWI wetlands', plain.color, 'solid'],
    ['NWI wetlands: Riverine', '#347ccb', 'solid'],
  ]);
  // What a kind does not set follows the layer.
  l.style = { line: 'dashed' };
  assert.equal(looksOf(l)(river).line, 'dashed');
  assert.match(layerSample(l), /#347ccb/);
  // A kind that is hidden is not in the legend.
  setFilter(l, { off: ['Riverine'] });
  assert.deepEqual(legend(), [['NWI wetlands', plain.color, 'dashed']]);
  assert.doesNotMatch(layerSample(l), /#347ccb/);
  // Styles are not data, so they do not make a figure need another check.
  setFilter(l, { off: undefined });
  const before = dataBehind(p);
  setKindStyle(l, 'Riverine', { color: '#df4e13' });
  assert.equal(dataChanged({ view: [0, 0, 1, 1], show: { layers: ['l1'] } }, before, dataBehind(p)), false);
  setKindStyle(l, 'Riverine', {});
  assert.equal('kindStyles' in l, false);
});

test('styles wait while a layer is listed by another attribute, and are saved', () => {
  const l = wetlands();
  l.features = l.features.map((f, i) => ({ ...f, attributes: { ...f.attributes, STATUS: i % 2 ? 'Draft' : 'Final' } }));
  setKindStyle(l, 'Riverine', { color: '#347ccb' });
  setFilter(l, { by: 'STATUS' });
  assert.equal(kindStyles(l).size, 0);
  setKindStyle(l, 'Draft', { fill: 'dots' });
  setFilter(l, { by: 'WETLAND_TYPE' });
  assert.deepEqual([...kindStyles(l)], [['Riverine', { color: '#347ccb' }]]);
  const saved = readProject(JSON.parse(JSON.stringify(project(l)))).layers[0];
  assert.deepEqual(saved.kindStyles, l.kindStyles);
  // Matching the layer again leaves the styles of the other attribute alone.
  clearKindStyles(l);
  assert.deepEqual(l.kindStyles, [{ by: 'STATUS', value: 'Draft', style: { fill: 'dots' } }]);
  setFilter(l, { by: 'STATUS' });
  clearKindStyles(l);
  assert.equal('kindStyles' in l, false);
  const one = { by: 'a', value: 'b', style: { color: '#347ccb' } };
  validateKindStyles([one]);
  for (const bad of [null, {}, [], [null], [{ ...one, value: 1 }], [{ ...one, style: undefined }], [{ ...one, style: { color: 'red' } }], [one, one]])
    assert.throws(() => validateKindStyles(bad), /Invalid/);
});

test('kinds without a color of their own share a gray and a line in the legend', () => {
  const l = wetlands();
  l.features = Array.from({ length: 30 }, (_, i) => ({ ...emergent, attributes: { WETLAND_TYPE: 'Type ' + (i % 15) } }));
  setKindStyle(l, 'Type 14', { color: '#347ccb' });
  const styles = kindStyles(l);
  for (const { value, style } of colorKinds(kindsOf(l).map(({ value }) => ({ value, style: styles.get(value) })))) setKindStyle(l, value, style);
  const colors = [...kindStyles(l).values()].map((s) => s.color);
  // No color stands for two named kinds.
  assert.equal(new Set(colors).size, 13);
  assert.equal(kindStyles(l).get('Type 14').color, '#347ccb');
  const p = project(l);
  const names = legendEntries(p, { layers: [l] }, { included: [], excluded: [], result: null }).map(([name]) => name);
  assert.equal(names.length, 13);
  assert.equal(names.at(-1), 'NWI wetlands: other kinds');
});

test('a style survives newer data that has only its kind, and any text can be a kind', () => {
  const l = wetlands();
  setKindStyle(l, 'Riverine', { fill: 'none' });
  // One kind with another fill does not change the symbol of the layer.
  l.features = [river, emergent];
  assert.equal(layerSample(l), layerSample({ ...l, kindStyles: undefined }));
  l.features = [river];
  assert.deepEqual(kindFields(l.features), []);
  assert.ok(keepsField(l));
  assert.equal(looksOf(l)(river).fill, 'none');
  l.features = [site(0, 0)];
  assert.ok(!keepsField(l));
  // Half of an emoji, and the same value under two attributes.
  assert.ok(styleId(l, 'Oak \ud83d'));
  assert.notEqual(styleId({ ...l, filter: { by: 'A' } }, 'Yes'), styleId({ ...l, filter: { by: 'B' } }, 'Yes'));
});

test('text too long to be a kind is not offered as one', () => {
  const l = wetlands();
  l.features = [emergent, shrub].map((f, i) => ({ ...f, attributes: { NOTES_TYPE: String(i).repeat(1200) } }));
  assert.ok(!kindFields(l.features).includes('NOTES_TYPE'));
});

test('the outline stays off a kind that is hidden unless it is also not screened', () => {
  const l = { ...wetlands({ by: 'WETLAND_TYPE', off: ['Riverine'] }), clear: true };
  assert.equal(clearLayers({ layers: [l] })[0].features.length, 4);
  setFilter(l, { skip: true });
  assert.equal(clearLayers({ layers: [l] })[0].features.length, 3);
  assert.equal(byKind(l).off[0], river);
});
