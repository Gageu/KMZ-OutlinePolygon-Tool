import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addFigure,
  applyTemplate,
  copyFigure,
  dataBehind,
  dataChanged,
  forgetLayer,
  freeKeys,
  keyTaken,
  missingFields,
  moveFigure,
  moveScopes,
  removeFigure,
  repairBases,
  templateOf,
  useStarter,
  valueOf,
  varsOf,
  viewOf,
} from '../src/figures.js';
import { example, trailExample } from '../src/example.js';
import { documentTemplate, lostFigures, readDocumentTemplate } from '../src/documents.js';
import { carryOver } from '../src/groups.js';
import { agentGuide, problemText } from '../src/guideText.js';
import { point } from '../src/layers.js';
import { contents, elementPlace, nextOver, ridersOf, snapTo } from '../src/layoutEditor.js';
import { anchorAt, spotOf } from '../src/notes.js';
import { pdfFile } from '../src/pdf.js';
import { createProject, readProject, withoutSpareImages } from '../src/project.js';
import { arrange, sheetJob } from '../src/sheet.js';
import { checkTemplate, freeName, parseTemplate, resizeSheet, starters, templateFile, unknownNames } from '../src/templates.js';

const numbers = (p) => p.figures.map((f) => f.id + ':' + f.number).join(' ');
const png = 'data:image/png;base64,iVBORw0KGgo=';

test('figure numbers follow the tabs unless someone chose their own', () => {
  const p = createProject({ ...example() });
  assert.equal(numbers(p), 'f1:1 f2:2');
  assert.deepEqual(moveFigure(p, 'f2', -1), [
    { id: 'f2', from: '2', to: '1' },
    { id: 'f1', from: '1', to: '2' },
  ]);
  const { figure, changes } = copyFigure(p, 'f2');
  assert.equal(figure.number, '2');
  assert.deepEqual(changes, [{ id: 'f1', from: '2', to: '3' }]);
  removeFigure(p, 'f2');
  assert.deepEqual(p.figures.map((f) => f.number), ['1', '2']);
  assert.notEqual(figure.id, 'f2');

  p.figures.forEach((f, i) => (f.number = ['A-1', 'A-7'][i]));
  assert.deepEqual(moveFigure(p, p.figures[1].id, -1), []);
  assert.deepEqual(p.figures.map((f) => f.number), ['A-7', 'A-1']);
  assert.equal(addFigure(p, p.templates[0].id, { view: [0.1, 0.3, 0.1, 0.1] }).number, 'A-2');
});

test('fields take the figure value, then the shared one, then the default', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const t = templateOf(p, f);
  t.fields.push({ key: 'permit', label: 'Permit', type: 'line', scope: 'project', default: 'None yet', required: true });
  const field = t.fields.at(-1);
  assert.equal(valueOf(p, f, field), 'None yet');
  p.values.permit = 'NWS-1';
  assert.equal(valueOf(p, f, field), 'NWS-1');
  f.values.permit = '';
  assert.equal(valueOf(p, f, field), '');
  assert.deepEqual(missingFields(p, f, t), ['Permit']);
  // Typed text can use the built-in values, and cannot replace them.
  f.values.permit = '{{project}} {{permit}}';
  t.fields.push({ key: 'project', label: 'Project', type: 'line', scope: 'figure', default: 'Wrong' });
  assert.equal(varsOf(p, f, t).permit, p.name + ' {{permit}}');
  assert.equal(varsOf(p, f, t).project, p.name);
});

test('new data marks only the figures that show it', () => {
  const p = createProject({ ...example() });
  const [constraints, vicinity] = p.figures;
  const marked = (change) => {
    const before = dataBehind(p);
    change();
    const after = dataBehind(p);
    return [constraints, vicinity].map((f) => dataChanged(f, before, after));
  };
  const shown = p.layers.find((l) => constraints.show.layers.includes(l.id));
  const other = p.layers.find((l) => !constraints.show.layers.includes(l.id));
  assert.deepEqual(marked(() => (shown.color = '#112233')), [false, false]);
  assert.deepEqual(marked(() => (shown.features = [...shown.features, point([-121.8, 47.5], 'New')])), [true, false]);
  assert.deepEqual(marked(() => (other.features = [])), [false, false]);
  // Outlines that go around a layer depend on what is in it.
  other.clear = true;
  assert.deepEqual(marked(() => (other.features = [point([-121.8, 47.5], 'New')])), [true, vicinity.show.outline]);
  assert.deepEqual(marked(() => p.features.pop()), [true, true]);
  constraints.image = { id: 'i1', source: '' };
  assert.equal(marked(() => p.features.pop())[0], false);
});

test('removing a layer or a basemap leaves every figure usable', () => {
  const p = createProject({ ...example() });
  assert.deepEqual(forgetLayer(p, 'l1').map((f) => f.id), ['f1']);
  assert.ok(!p.figures[0].show.layers.includes('l1'));
  p.figures[0].show.base = 'topo';
  assert.deepEqual(repairBases(p).map((f) => f.id), ['f1']);
  assert.equal(p.figures[0].show.base, 'overview');
});

test('project files keep figures and templates, and refuse broken links', () => {
  for (const make of [example, trailExample]) {
    const p = createProject({ ...make() });
    const copy = () => JSON.parse(JSON.stringify(p));
    assert.deepEqual(readProject(copy()).figures, p.figures);
    assert.throws(() => readProject({ ...copy(), version: 1 }), /earlier version/);
    assert.throws(() => readProject({ ...copy(), version: 3 }), /newer version/);
    for (const spoil of [
      (d) => (d.figures[0].template = 't99'),
      (d) => (d.figures[0].show.layers = [7]),
      (d) => (d.figures[0].view = [0, 0]),
      (d) => (d.figures[0].notes = [{ id: 'n1', text: 'x', on: 'ground', at: ['a', 1], to: [0, 0] }]),
      (d) => d.figures.push(d.figures[0]),
      (d) => (d.templates[0].elements[0].x = -4),
      (d) => (d.images = { i1: { name: 'x', src: 'https://example.org/x.png' } }),
    ]) {
      const data = copy();
      spoil(data);
      assert.throws(() => readProject(data), undefined, String(spoil));
    }
  }
});

test('a save leaves out pictures nothing uses', () => {
  const p = createProject({ ...example() });
  p.images = { i1: { name: 'Used', src: png }, i2: { name: 'Spare', src: png }, i3: { name: 'Logo', src: png } };
  p.figures[0].image = { id: 'i1', source: '' };
  p.doc.logo = 'i3';
  assert.deepEqual(Object.keys(withoutSpareImages(p).images).sort(), ['i1', 'i3']);
  assert.equal(Object.keys(p.images).length, 3);
});

test('template checks list every problem at once and read an answer wrapped in prose', () => {
  const good = JSON.parse(JSON.stringify(templateFile(starters.find((s) => s.id === 'reportExhibit'))));
  assert.deepEqual(checkTemplate(good).must, []);
  const bad = structuredClone(good);
  bad.font = 'Comic Sans';
  bad.elements.find((e) => e.type === 'map').w = 40;
  bad.elements.push({ type: 'text', text: '{{nothing}}', x: 1, y: 1, w: 1, h: 1 }, { type: 'video', x: 1, y: 1, w: 1, h: 1 });
  const { must, check } = checkTemplate(bad);
  for (const expected of [/font/, /runs off the sheet/, /nothing/, /video/])
    assert.ok(must.some((m) => expected.test(m)), String(expected));
  for (const m of must) assert.ok(problemText(must, check).includes(m));
  const wrapped = parseTemplate('Here it is:\n```json\n' + JSON.stringify(good) + '\n```\nAnything else?');
  assert.equal(wrapped.name, good.name);
  // Remote pictures would tell another server who opened the project.
  const remote = structuredClone(good);
  remote.elements.push({ type: 'image', src: 'https://example.org/a.png', x: 1, y: 1, w: 1, h: 1 });
  const checked = checkTemplate(remote);
  assert.doesNotMatch(JSON.stringify(checked.template), /example\.org/);
  assert.ok(checked.check.some((m) => /src/.test(m)));
  assert.ok(checkTemplate({ ...good, images: { i1: { name: 'x', src: 'https://example.org/a.png' } } }).must.length);
  for (const odd of [null, [], 'x', 7, {}, { format: 'review-figure-template', elements: [null, 4], fields: 'x', sheet: [] }])
    assert.ok(checkTemplate(odd).must.length);
});

test('the example in the agent guide passes the checks', () => {
  for (const guide of [agentGuide(), ...starters.map((s) => agentGuide({ ...s, id: 't1' }))]) {
    const blocks = [...guide.matchAll(/```json\n([\s\S]*?)```/g)];
    assert.ok(blocks.length);
    for (const [, json] of blocks) assert.deepEqual(checkTemplate(JSON.parse(json)).must, []);
  }
});

test('files for an agent leave out pictures and default text', () => {
  const t = structuredClone(starters.find((s) => s.id === 'reportExhibit'));
  t.fields.push({ key: 'client', label: 'Client', type: 'line', scope: 'project', default: 'Private client' });
  t.elements.push({ id: 'e99', type: 'image', image: 'i1', x: 1, y: 1, w: 1, h: 1 });
  const images = { i1: { name: 'logo.png', src: png } };
  const whole = JSON.stringify(templateFile(t, images));
  assert.match(whole, /Private client/);
  assert.match(whole, /base64/);
  assert.doesNotMatch(JSON.stringify(templateFile(t, images, true)), /Private client|base64/);
  assert.doesNotMatch(agentGuide(t), /Private client|base64/);
});

test('resizing the paper keeps every element on it', () => {
  for (const starter of starters)
    for (const size of [
      [8.5, 11],
      [17, 11],
      [4, 4],
      [36, 24],
    ]) {
      const t = resizeSheet(structuredClone(starter), size);
      for (const e of t.elements)
        assert.ok(
          e.x >= 0 && e.y >= 0 && e.x + e.w <= size[0] + 0.011 && e.y + e.h <= size[1] + 0.011,
          [starter.id, size, e.type].join(' '),
        );
    }
});

test('a long legend takes its room from the map and stays on the sheet', () => {
  const t = structuredClone(starters.find((s) => s.elements.some((e) => e.grow)));
  const legend = t.elements.find((e) => e.type === 'legend');
  const entries = (n) => Array.from({ length: n }, (_, i) => ['Layer ' + i, 'area', {}]);
  const short = arrange(t, entries(2)),
    long = arrange(t, entries(24));
  assert.ok(long.slot[3] < short.slot[3]);
  assert.ok(long.boxes[legend.id][3] > short.boxes[legend.id][3]);
  for (const [, y, , h] of Object.values(long.boxes)) assert.ok(y >= 0 && y + h <= long.h + 0.01);
});

test('notes on the ground come back to the click that placed them', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const job = sheetJob(p, f, templateOf(p, f), { included: p.features, excluded: [], result: null });
  const [x, y, w, h] = job.layout.slot;
  const view = { centerX: f.view[0], centerY: f.view[1], worldPx: w / f.view[2] };
  const click = [x + w * 0.3, y + h * 0.7];
  const anchor = anchorAt(click, job, view);
  assert.equal(anchor.on, 'ground');
  spotOf({ ...anchor, to: [0, 0] }, job, view).forEach((v, i) => assert.ok(Math.abs(v - click[i]) < 1e-3));
  assert.equal(anchorAt([1, 1], job, view), null);
});

test('elements snap to nearby lines, and a filled box carries what is on it', () => {
  const [across, down] = snapTo([1.04, 3, 2, 1], [[1, 6, 4, 1]], [11, 8.5], 0.06);
  assert.ok(Math.abs(across.by + 0.04) < 1e-9);
  assert.ok(!down);
  const box = { type: 'box', x: 1, y: 1, w: 4, h: 3, fill: '#ffffff' };
  const under = { type: 'text', x: 2, y: 2, w: 1, h: 1 };
  const on = { type: 'legend', x: 1, y: 1, w: 4, h: 3 };
  const partly = { type: 'text', x: 4, y: 2, w: 3, h: 1 };
  const t = { elements: [under, box, on, partly] };
  assert.deepEqual(ridersOf(t, box), [on]);
  delete box.fill;
  assert.deepEqual(ridersOf(t, box), []);
});

test('a PDF has one page for each figure at its own size, with a sound index', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]);
  const file = pdfFile('Río (draft)', [
    { jpeg, width: 3300, height: 2550, sheet: [11, 8.5] },
    { jpeg, width: 5100, height: 3300, sheet: [17, 11] },
  ]);
  const text = Buffer.from(file).toString('latin1');
  assert.match(text, /\/MediaBox \[\s*0 0 792 612\s*\]/);
  assert.match(text, /\/MediaBox \[\s*0 0 1224 792\s*\]/);
  const start = Number(/startxref\s+(\d+)/.exec(text)[1]);
  assert.equal(text.slice(start, start + 4), 'xref');
  const rows = [...text.slice(start).matchAll(/^(\d{10}) \d{5} n/gm)];
  assert.ok(rows.length > 6);
  rows.forEach(([, at], i) => assert.ok(text.slice(Number(at)).startsWith(`${i + 1} 0 obj`)));
});

test('a starter is added to a project once', () => {
  const p = createProject();
  assert.equal(useStarter(p, 'sitePlan'), useStarter(p, 'sitePlan'));
  assert.equal(p.templates.length, 1);
  const f = addFigure(p, useStarter(p, 'vicinity').id, { view: [0.16, 0.35, 0.0001, 0.0001] });
  assert.equal(f.show.base, 'overview');
  assert.ok(f.view[2] > 0.001);
});

test('a view dragged past the edge of the world still saves and opens', () => {
  const p = createProject({ ...example() });
  p.figures[0].view = viewOf({ centerX: -0.02, centerY: 1.3, worldPx: 256 }, 800, 600);
  assert.deepEqual(p.figures[0].view.slice(0, 2), [0, 1]);
  readProject(JSON.parse(JSON.stringify(p)));
});

test('a copied template always gets a name that opens again', () => {
  const p = createProject({ ...example() });
  const name = 'A'.repeat(58);
  for (let n = 0; n < 3; n++) p.templates.push({ ...structuredClone(p.templates[0]), id: 't9' + n, name: freeName(p, name, ' copy') });
  const names = p.templates.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.every((n) => n.length <= 60));
  assert.ok(names.at(-1).endsWith(' copy 3'));
  readProject(JSON.parse(JSON.stringify(p)));
});

test('a field keeps what was typed when it becomes shared, or stops being shared', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const t = templateOf(p, f);
  const g = addFigure(p, t.id, { view: [0.1, 0.3, 0.1, 0.1] });
  const set = (scope) => {
    const was = { ...t };
    t.fields = [...t.fields.filter((x) => x.key !== 'firm'), { key: 'firm', label: 'Firm', type: 'line', scope }];
    moveScopes(p, was, t);
    return t.fields.at(-1);
  };
  set('project');
  p.values.firm = 'Acme';
  let field = set('figure');
  assert.deepEqual([f, g].map((x) => valueOf(p, x, field)), ['Acme', 'Acme']);
  delete p.values.firm;
  g.values.firm = 'Other';
  field = set('project');
  assert.equal(p.values.firm, 'Acme');
  assert.ok(!Object.hasOwn(f.values, 'firm'));
  assert.equal(valueOf(p, g, field), 'Other');

  // Shared, then separate, then shared again: the old shared value is out of date.
  set('figure');
  f.values.firm = g.values.firm = 'Beta';
  field = set('project');
  assert.equal(p.values.firm, 'Beta');
  assert.ok(!Object.hasOwn(g.values, 'firm'));
});

test('a template that joins the project never takes over another shared picture', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const t = templateOf(p, f);
  p.images.i9 = { src: png, name: 'a.png' };
  t.fields.push({ key: 'logo', label: 'Logo', type: 'image', scope: 'project' });
  p.values.logo = 'i9';
  const joining = {
    fields: [{ key: 'logo', label: 'Logo text', type: 'line', scope: 'project' }],
    elements: [{ id: 'e1', type: 'text', text: 'By {{logo}}' }],
  };
  assert.equal(valueOf(p, f, joining.fields[0]), '');
  freeKeys(p, joining);
  assert.equal(joining.fields[0].key, 'logo2');
  assert.equal(joining.elements[0].text, 'By {{logo2}}');
  const same = { fields: [{ key: 'logo', label: 'Logo', type: 'image', scope: 'project' }], elements: [{ id: 'e1', type: 'image', field: 'logo' }] };
  freeKeys(p, same);
  assert.equal(same.elements[0].field, 'logo');
});

test('a picture never turns into text when a key changes type', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const t = templateOf(p, f);
  p.images.i9 = { src: png, name: 'a.png' };
  t.fields.push({ key: 'photo', label: 'Photo', type: 'image', scope: 'figure' });
  f.values.photo = 'i9';
  assert.equal(keyTaken(p, 'photo', 'line'), true);
  assert.equal(keyTaken(p, 'photo', 'image'), false);
  const other = { ...structuredClone(t), id: 't99', name: 'Other' };
  other.fields.at(-1).type = 'line';
  p.templates.push(other);
  applyTemplate(p, f, 't99');
  assert.equal(varsOf(p, f, other).photo, '');
  f.values.photo = 'Looking north';
  applyTemplate(p, f, t.id);
  assert.equal(valueOf(p, f, t.fields.at(-1)), '');
});

test('field names that JavaScript also uses are ordinary fields', () => {
  const p = createProject({ ...example() });
  const [f] = p.figures;
  const t = templateOf(p, f);
  t.fields.push({ key: 'constructor', label: 'Constructor', type: 'line', scope: 'figure', required: true });
  assert.equal(varsOf(p, f, t).constructor, '');
  assert.ok(missingFields(p, f, t).includes('Constructor'));
});

test('text can use the date, and names with no field are found', () => {
  const t = structuredClone(starters[0]);
  t.elements.find((e) => e.type === 'text').text = 'Printed {{today}}';
  const { must } = checkTemplate({ ...t, sheet: { width: t.sheet[0], height: t.sheet[1] } });
  assert.deepEqual(must, []);
  assert.deepEqual(unknownNames(t, '{{today}} {{title}} {{client}}'), ['client']);
});

test('a document template never points at a figure of another project', () => {
  const p = createProject({ ...example() });
  p.doc.sections = [{ kind: 'text', heading: 'Site', text: 'See Figure {{figure:f2}}' }];
  const file = documentTemplate(p.doc);
  assert.ok(!JSON.stringify(file).includes('figure:f2'));
  file.doc.sections[0].text = 'See Figure {{figure:f1}}';
  p.doc = readDocumentTemplate(file);
  assert.equal(lostFigures(p).length, 1);
});

test('newer site data keeps the group and filter state of each feature', () => {
  const site = (over) => ({ folderId: 'Root', name: 'Pipeline', type: 'line', ...over });
  const old = [site({ group: 'g1' }), site({ group: 'g2' }), site({ group: 'g2', off: true })];
  const same = carryOver(old, [site(), site(), site()]);
  assert.deepEqual(same.features.map((f) => [f.group, !!f.off]), [['g1', false], ['g2', false], ['g2', true]]);
  assert.equal(same.unsure, 0);
  // With one more the order may have shifted, so all of them need a look.
  assert.equal(carryOver(old, [site(), site(), site(), site()]).unsure, 4);
  assert.equal(carryOver([site({ group: 'g1' })], [site(), site()]).unsure, 0);
  assert.equal(carryOver(old, [site({ name: 'Well' })]).unsure, 1);
});

test('the sheet list groups by kind, and order moves past what an element touches', () => {
  const e = (id, type, x, y, w, h) => ({ id, type, x, y, w, h });
  const t = { elements: [e('a', 'text', 0, 5, 2, 1), e('far', 'line', 9, 0, 0, 3), e('b', 'text', 0, 1, 2, 1), e('top', 'box', 1, 4, 3, 3)] };
  assert.deepEqual(contents(t).map(([name, list]) => [name, ...list.map((x) => x.id)]), [['Text', 'b', 'a'], ['Lines and boxes', 'far', 'top']]);
  assert.equal(elementPlace(t.elements[1]), '9 in from left');
  assert.equal(nextOver(t, t.elements[0], 1), 3);
  assert.equal(nextOver(t, t.elements[0], -1), -1);
  assert.equal(nextOver(t, t.elements[3], -1), 0);
});
