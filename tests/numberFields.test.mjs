import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchState } from '../src/numberFields.js';

test('a pending search identifies the scope of the last applied results', () => {
  const project = { units: 'imperial', searchMeters: 0 };
  const draft = searchState(project, 5000);
  assert.equal(draft.pending, true);
  assert.equal(draft.scope, 'overlaps only');
  assert.equal(draft.meters, 1524);
  assert.equal(project.searchMeters, 0);
  project.searchMeters = draft.meters;
  assert.equal(searchState(project, 5000).pending, false);
  assert.match(searchState(project, 0).scope, /5,000 ft/);
  assert.equal(searchState(project, 0).pending, true);
});

test('rounded display values do not change the applied distance at the 10 km limit', () => {
  const project = { units: 'imperial', searchMeters: 10000 };
  const shown = searchState(project, 32808.4);
  assert.equal(shown.pending, false);
  assert.equal(shown.error, '');
  assert.equal(shown.meters, 10000);
  project.searchMeters = 0;
  assert.ok(searchState(project, 32808.4).error);
  assert.equal(searchState(project, 32808.39).error, '');
  project.units = 'metric';
  assert.equal(searchState(project, 10000).error, '');
  for (const n of [NaN, -1, 10000.01, Infinity]) {
    assert.ok(searchState(project, n).error);
    assert.ok(searchState(project, n).pending);
  }
});
