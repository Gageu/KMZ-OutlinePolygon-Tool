import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, readProject } from '../src/project.js';
import { compile, wordFile } from '../src/documents.js';
import { readZipEntry } from '../src/zip.js';
import { citeLayer, cite, staleCitations } from '../src/evidence.js';
import { point } from '../src/layers.js';
import { record, reviewSections } from '../src/workflows.js';

const result = { ringWgs84: [] };
const layer = (name, notes) => ({
  name,
  source: 'County GIS',
  kind: 'wetland',
  visible: true,
  features: [point([-121.8, 47.5], 'a'), point([-121.8, 47.6], 'b')],
  notes,
});
function setup() {
  const p = createProject({ layers: [layer('Wetlands'), layer('Streams')] });
  const item = record(p.review, 'water');
  item.source = 'Site visit, June 3';
  const hits = [[p.layers[0].features[0]], []];
  const stale = (h = hits) => staleCitations(item, p, result, h, []).map(({ state }) => state);
  const now = (i, h = hits) => citeLayer(p, i, result, h, []);
  return { p, item, hits, stale, now };
}

test('a citation is flagged when the screening changes and updated in place', () => {
  const { p, item, hits, stale, now } = setup();
  assert.equal(cite(item, now(0)), false);
  cite(item, now(1));
  item.source += '\nReviewed by the biologist';
  assert.deepEqual(stale(), []);

  const more = [p.layers[0].features, []];
  assert.deepEqual(stale(more), ['old']);
  const [{ now: current }] = staleCitations(item, p, result, more, []);
  assert.equal(cite(item, current), true);
  assert.deepEqual(stale(more), []);
  assert.equal(
    item.source,
    ['Site visit, June 3', now(0, more), now(1, more), 'Reviewed by the biologist'].join('\n'),
  );

  // A note makes the new citation start with the old one, and the reverse.
  p.layers[0].notes = 'Field check done';
  assert.deepEqual(stale(more), ['old']);
  cite(item, now(0, more));
  assert.equal(item.source.split('Field check done').length, 2);
  p.layers[0].notes = '';
  assert.deepEqual(stale(more), ['old']);
  cite(item, now(0, more));
  assert.ok(!item.source.includes('Field check done'));
  assert.deepEqual(stale(more), []);

  // Nothing is flagged while the boundary is still being calculated.
  assert.deepEqual(staleCitations(item, p, null, [], []), []);
  assert.deepEqual(readProject(JSON.parse(JSON.stringify(p))).review, p.review);
  item.cited = 'x';
  assert.throws(() => readProject(p), /Invalid review data/);
});

test('edited, removed and renamed citations never lose the words someone typed', () => {
  const { p, item, stale, now } = setup();
  const none = [[], []];
  cite(item, now(0));
  item.source = item.source.replace('1 of 2 features', 'Only one feature');
  assert.deepEqual(stale(), []);
  assert.deepEqual(stale(none), ['edited']);
  cite(item, now(0, none));
  assert.match(item.source, /Only one feature/);
  assert.match(item.source, /0 of 2 features/);
  assert.deepEqual(stale(none), []);

  p.layers[0].name = 'NWI';
  assert.deepEqual(stale(none), ['gone']);
  item.source = 'Site visit, June 3';
  assert.deepEqual(stale(none), []);
});

test('citations of layers with matching names are kept apart', () => {
  const { p, item, hits, stale, now } = setup();
  const none = [[], []];
  // One layer's name ends the other's.
  p.layers[1].name = 'Mapped Wetlands';
  for (const order of [
    [0, 1],
    [1, 0],
  ]) {
    Object.assign(item, { source: '', cited: [] });
    for (const i of order) cite(item, now(i), p.layers);
    cite(item, now(0, none), p.layers);
    assert.equal(item.source, order.map((i) => now(i, none)).join('\n'));
    assert.deepEqual(stale(none), []);
  }
  Object.assign(item, { source: '', cited: [] });
  cite(item, now(1), p.layers);
  cite(item, now(0), p.layers);
  item.source = now(1);
  assert.deepEqual(stale(none), []);

  // A citation still counts when someone made it part of a list.
  item.source = `- ${now(1)}\n- ${now(0)}`;
  cite(item, now(0, none), p.layers);
  assert.equal(item.source, `- ${now(1)}\n- ${now(0, none)}`);

  // Two layers with one name and source: add both and never guess which changed.
  p.layers[1].name = 'Wetlands';
  Object.assign(item, { source: '', cited: [] });
  assert.equal(cite(item, now(0), p.layers), false);
  assert.equal(cite(item, now(1), p.layers), false);
  assert.equal(item.source, [now(0), now(1)].join('\n'));
  assert.deepEqual(stale(), []);
  const changed = staleCitations(item, p, result, none, []);
  assert.deepEqual(
    changed.map(({ state, now: next }) => [state, next]),
    [['shared', undefined]],
  );
  assert.equal(hits[0].length, 1);
});

test('a typed note that is later added to the layer is not repeated', () => {
  const { p, item, stale, now } = setup();
  cite(item, now(0));
  item.source += '\nField check done';
  p.layers[0].notes = 'Field check done';
  assert.deepEqual(stale(), []);
  cite(item, now(0));
  assert.equal(item.source.split('Field check done').length, 2);
});

test('an out-of-date citation shows the result without the source lines', () => {
  const { p, item, now } = setup();
  p.layers[0].source = 'Cell one\nCell two';
  cite(item, now(0));
  const [{ shown }] = staleCitations(item, p, result, [[], []], []);
  assert.match(shown, /^0 of 2 features/);
});

test('a clean copy leaves out tracking but still marks unanswered prompts', async () => {
  const p = createProject();
  p.doc.sections = [{ heading: 'Review', kind: 'ea', text: '' }];
  Object.assign(record(p.review, 'need'), {
    text: 'Replace the culvert',
    owner: 'Project manager',
    due: '2027-01-07',
    status: 'pending',
  });
  const text = async () =>
    (await readZipEntry(wordFile(compile(p, null, []), null, 1), 'word/document.xml')).text;
  assert.match(await text(), /Follow-up · Assigned to Project manager · Target 2027-01-07/);
  p.tracking = false;
  const clean = await text();
  assert.doesNotMatch(clean, /Project manager|2027-01-07|Follow-up/);
  assert.match(clean, /Replace the culvert/);
  assert.match(clean, /\[Response pending\]/);
  assert.match(clean, /Working draft for review/);
  assert.ok(reviewSections(p.review)[0].items[0].status);
  assert.equal(readProject(JSON.parse(JSON.stringify(p))).tracking, false);
  assert.throws(() => readProject({ ...p, tracking: 'no' }), /Invalid project/);
  const { tracking, ...older } = p;
  assert.equal(readProject(older).tracking, true);
});
