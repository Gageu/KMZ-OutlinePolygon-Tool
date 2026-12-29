import test from 'node:test';
import assert from 'node:assert/strict';
import { colors, layerColor, layerLook, originalColor, symbolOf, point, serviceLayer } from '../src/layers.js';
import { areaLook, choices, colorGroups, dashes, lookOf, palette, sample, siteLook } from '../src/symbols.js';
import { outlineEntries } from '../src/figure.js';
import { History } from '../src/history.js';
import { createProject, readProject } from '../src/project.js';
import { mergeLayers } from '../src/cells.js';
import { publicBounds } from '../src/catalog.js';
import { example, trailExample } from '../src/example.js';

test('legend symbols follow the geometry they describe', () => {
  const pt = point([0, 0], 'A');
  const line = { ...pt, type: 'line' };
  const area = { ...pt, type: 'polygon' };
  assert.equal(symbolOf([]), 'point');
  assert.equal(symbolOf([pt]), 'point');
  assert.equal(symbolOf([line]), 'line');
  assert.equal(symbolOf([pt, line]), 'route');
  assert.equal(symbolOf([pt, line, area]), 'area');
  assert.equal(symbolOf(example().features), 'point');
  assert.equal(symbolOf(trailExample().features), 'route');
});

test('layer colors follow the category unless chosen, and survive saving and merging', () => {
  const p = createProject({ ...example() });
  const [layer] = p.layers;
  assert.equal(layerColor(layer), colors.wetland);
  layer.color = '#C0392B';
  assert.equal(layerColor(readProject(JSON.parse(JSON.stringify(p))).layers[0]), '#C0392B');
  for (const color of ['red', '#fff', '#12345g', 'url(x)', 7]) {
    layer.color = color;
    assert.throws(() => readProject(p), /layer color/);
  }
  const data = { type: 'FeatureCollection', features: [] };
  const final = serviceLayer('habitat', publicBounds('Tacoma'), data);
  const proposed = serviceLayer('proposed', publicBounds('Tacoma'), data);
  assert.notEqual(layerColor(final), layerColor(proposed));
  // The color of a dataset is its original look, not a choice.
  assert.equal(originalColor(proposed), layerColor(proposed));
  proposed.color = '#111111';
  const more = serviceLayer('proposed', publicBounds('Olympia'), data);
  assert.equal(layerColor(mergeLayers({ ...proposed, cells: [proposed.bounds] }, [more])), '#111111');
});

test('styles win over the category, the template and the whole site, in that order', () => {
  const p = createProject({ ...example() });
  const [layer] = p.layers;
  assert.equal(layerLook(layer).fill, 'diagonal');
  layer.style = { fill: 'dots', line: 'dashed' };
  assert.deepEqual([layerLook(layer).color, layerLook(layer).fill], [colors.wetland, 'dots']);
  assert.equal(siteLook(p).color, '#143f71');
  p.figure.frame = { siteColor: '#ffff00' };
  assert.equal(siteLook(p).color, '#ffff00');
  p.siteStyle = { color: '#ba2f3a', marker: 'star' };
  assert.deepEqual([siteLook(p).color, siteLook(p).marker], ['#ba2f3a', 'star']);
  p.areaStyle = { line: 'dotted', color: '#111111' };
  p.groups = [{ id: 'g1', name: 'North', style: { color: '#347ccb' } }];
  assert.deepEqual([areaLook(p, 'g1').color, areaLook(p, 'g1').line], ['#347ccb', 'dotted']);
  assert.equal(areaLook(p, '').color, '#111111');
});

test('styles survive saving, undo and merging, and bad ones are refused', () => {
  const p = createProject({ ...example() });
  const styles = () => {
    p.siteStyle = { marker: 'diamond', size: 'large' };
    p.areaStyle = { color: '#457729', weight: 'thick' };
    p.layers[0].style = { fill: 'cross' };
    p.groups = [{ id: 'g1', name: 'North', style: { color: '#347ccb' } }];
  };
  const copy = () => JSON.parse(JSON.stringify(p));
  styles();
  const back = readProject(copy());
  assert.deepEqual(back.siteStyle, p.siteStyle);
  assert.deepEqual(back.areaStyle, p.areaStyle);
  assert.deepEqual(back.layers[0].style, p.layers[0].style);
  assert.deepEqual(back.groups[0].style, p.groups[0].style);
  const refused = [
    null,
    [],
    'red',
    { marker: 'pin' },
    { marker: 'constructor' },
    { line: ['solid'] },
    { color: 'url(x)' },
    { color: 7 },
    { width: 3 },
  ];
  for (const bad of refused)
    for (const put of [
      () => (p.siteStyle = bad),
      () => (p.areaStyle = bad),
      () => (p.layers[0].style = bad),
      () => (p.groups[0].style = bad),
    ]) {
      styles();
      put();
      assert.throws(() => readProject(copy()), /Invalid map style/, JSON.stringify(bad));
    }

  styles();
  const history = new History();
  history.reset(p);
  p.layers[0].style = { fill: 'none' };
  p.groups[0].style = { color: '#000000' };
  history.record(p, {}, 'change map style');
  const { project } = history.undo();
  assert.deepEqual([project.layers[0].style, project.groups[0].style], [{ fill: 'cross' }, { color: '#347ccb' }]);

  const data = { type: 'FeatureCollection', features: [] };
  const first = { ...serviceLayer('habitat', publicBounds('Tacoma'), data), style: { fill: 'dots' } };
  const more = serviceLayer('habitat', publicBounds('Olympia'), data);
  assert.deepEqual(mergeLayers({ ...first, cells: [first.bounds] }, [more]).style, { fill: 'dots' });
});

test('coloring groups keeps chosen colors, and the legend names each styled group', () => {
  const p = createProject({ ...example() });
  p.groups = Array.from({ length: 14 }, (_, i) => ({ id: 'g' + i, name: 'Group ' + i }));
  p.groups[1].style = { color: '#df4e13', line: 'dashed' };
  const ids = p.groups.map((g) => g.id);
  const names = (list) => outlineEntries(p, list).map(([name]) => name);
  assert.deepEqual(names(ids), ['Review area', 'Group 1']);
  const colored = colorGroups(p.groups);
  assert.equal(colored[1].style.color, '#df4e13');
  assert.equal(new Set(colored.slice(0, 12).map((g) => g.style.color)).size, 12);
  const plain = colorGroups(colored, true);
  assert.deepEqual([plain[0].style, plain[1].style], [undefined, { line: 'dashed' }]);
  p.groups = colored;
  // A group whose color happens to match the whole site is still named.
  assert.deepEqual(names(ids.slice(0, 3)), ['Group 0', 'Group 1', 'Group 2']);
  // Too many to list. The rest share a line that matches none of them.
  assert.deepEqual([names(ids).length, names(ids).at(-1)], [13, 'Other groups']);
  p.groups = [];
  assert.deepEqual(names(['']), ['Review area']);
});

test('every style choice has its own sample, and only solid lines have no dashes', () => {
  const look = lookOf('layer');
  for (const [key, values] of Object.entries(choices)) {
    const symbol = ['marker', 'size'].includes(key) ? 'point' : key === 'fill' ? 'area' : 'line';
    const made = Object.keys(values).map((v) => sample(symbol, { ...look, [key]: v }));
    assert.equal(new Set(made).size, made.length, key);
    assert.ok(made.every((svg) => !/NaN|undefined/.test(svg)));
  }
  const solid = Object.keys(choices.line).filter((line) => !dashes({ line }, 3).length);
  assert.deepEqual(solid, ['solid']);
  assert.ok(Object.keys(palette).every((c) => /^#[0-9a-f]{6}$/.test(c)));
});
