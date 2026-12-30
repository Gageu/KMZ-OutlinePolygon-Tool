import test from 'node:test';
import assert from 'node:assert/strict';
import { History, copyProject, sameBoundary } from '../src/history.js';
import { createProject, readProject } from '../src/project.js';
import { example } from '../src/example.js';
import { point } from '../src/layers.js';
import { record } from '../src/workflows.js';

test('undo and redo restore exact project states without sharing editable data', () => {
  const h = new History();
  let p = createProject({ ...example() });
  h.reset(p);
  const start = JSON.stringify(p);
  assert.equal(h.undo(), null);

  p.features.push(point([-121.8, 47.5], 'Added'));
  h.record(p, 'map', 'add point');
  record(p.review, 'sepa_water', 'sepa').text = 'Changed';
  p.layers[0].notes = 'Checked';
  h.record(p, 'figure:f1', 'edit worksheet');
  const end = JSON.stringify(p);
  const back = h.undo();
  assert.equal(back.label, 'edit worksheet');
  assert.equal(back.place, 'figure:f1');
  p = back.project;
  assert.notEqual(p.layers[0].notes, 'Checked');
  assert.equal(p.features.at(-1).name, 'Added');

  // Editing a restored project must not alter the states kept for redo.
  p.layers[0].notes = 'Stray';
  p.features.pop();
  assert.equal(JSON.stringify(h.undo().project), start);
  h.redo();
  const forward = h.redo();
  assert.equal(JSON.stringify(forward.project), end);
  assert.equal(forward.place, 'figure:f1');
  assert.equal(h.redo(), null);
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(forward.project))).layers[0].notes, 'Checked');
});

test('snapshots share imported geometry and tiles instead of copying them', () => {
  const p = createProject({ ...example(), offline: { topo: { cells: [[0]], tiles: { a: 'x' }, date: '' } } });
  const copy = copyProject(p);
  assert.equal(copy.offline.topo.tiles, p.offline.topo.tiles);
  assert.notEqual(copy.features, p.features);
  assert.equal(copy.features[0], p.features[0]);
  p.layers[0].omitted = [point([-121.8, 47.5], 'Off')];
  assert.equal(copyProject(p).layers[0].omitted[0], p.layers[0].omitted[0]);
  assert.notEqual(copyProject(p).layers[0].omitted, p.layers[0].omitted);
  assert.notEqual(copy.layers[0], p.layers[0]);
  assert.notEqual(copy.doc.sections[0], p.doc.sections[0]);
});

test('typing in one field is one step, and saved states stay reachable', () => {
  const h = new History(4);
  const p = createProject();
  h.reset(p);
  assert.equal(h.dirty, false);
  for (const [i, name] of ['A', 'AB', 'ABC'].entries()) {
    p.name = name;
    h.record(p, 'map', 'type', 'name', i * 100);
  }
  assert.equal(h.entries.length, 2);
  h.markSaved();
  assert.equal(h.dirty, false);
  p.name = 'ABCD';
  h.record(p, 'map', 'type', 'name', 400);
  assert.equal(h.dirty, true);
  assert.equal(h.undo().project.name, 'ABC');
  assert.equal(h.dirty, false);
  assert.equal(h.undo().project.name, 'Untitled project');
  assert.equal(h.dirty, true);

  // A new edit replaces the redo branch, including a saved state on it.
  p.name = 'New';
  h.record(p, 'map', 'rename');
  assert.equal(h.redo(), null);
  assert.equal(h.dirty, true);
  for (let i = 0; i < 9; i++) h.record(p, 'map', 'step ' + i);
  assert.equal(h.entries.length, 4);
  assert.equal(h.undoLabel, 'step 8');
});

test('edits made while a file is being written stay unsaved', () => {
  const h = new History();
  const p = createProject();
  h.reset(p);
  p.name = 'First';
  h.record(p, 'map', 'edit name', 'name', 0);
  const written = h.current;
  p.name = 'First and more';
  h.record(p, 'map', 'edit name', 'name', 10);
  h.markSaved(written);
  assert.equal(h.dirty, true);
  h.markSaved();
  assert.equal(h.dirty, false);
});

test('only geometry changes need a new boundary after undo', () => {
  const a = createProject({ ...example() });
  const b = copyProject(a);
  b.doc.title = 'Other';
  b.layers.pop();
  assert.ok(sameBoundary(a, b));
  assert.ok(!sameBoundary(a, { ...b, buffer: 1 }));
  b.features.pop();
  assert.ok(!sameBoundary(a, b));
});
