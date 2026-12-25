import test from 'node:test';
import assert from 'node:assert/strict';
import { colors, layerColor, symbolOf, point, serviceLayer } from '../src/layers.js';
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
  proposed.color = '#111111';
  const more = serviceLayer('proposed', publicBounds('Olympia'), data);
  assert.equal(layerColor(mergeLayers({ ...proposed, cells: [proposed.bounds] }, [more])), '#111111');
});
