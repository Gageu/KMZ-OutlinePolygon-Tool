import test from 'node:test';
import assert from 'node:assert/strict';
import { groups, record, reviewStatus, newReview, openItems } from '../src/workflows.js';
import { reviewUI } from '../src/reviewUI.js';

const today = '2026-03-10';
const order = (r) => groups(r).flatMap(([, tasks]) => tasks.map(([key]) => key));
const keys = ({ items }) => items.map(({ key }) => key);
const labels = ({ choices }) => choices.map(({ label, count }) => `${label} (${count})`);
const assign = (r, entries) => {
  for (const [key, value] of Object.entries(entries)) Object.assign(record(r, key), value);
};
const close = (r, ...list) =>
  list.forEach((key) => Object.assign(record(r, key), { status: 'ready', text: 'Done' }));

test('open items run by target date, with ties in worksheet order and undated items last', () => {
  const r = newReview();
  assert.deepEqual(keys(openItems(r, '', today)), order(r));
  assign(r, {
    decision: { due: '2026-04-01' },
    need: { due: '2026-03-01' },
    land: { due: '2026-04-01' },
    eaRecord: { due: '2025-12-31' },
  });
  close(r, 'action');
  const dated = ['eaRecord', 'need', 'decision', 'land'];
  const undated = order(r).filter((key) => key !== 'action' && !dated.includes(key));
  assert.deepEqual(keys(openItems(r, '', today)), [...dated, ...undated]);
  assert.equal(openItems(r, '', today).items.length, reviewStatus(r).outstanding.length);
  // Sorting never reorders the worksheet itself.
  assert.deepEqual(
    reviewStatus(r).outstanding.map(([key]) => key),
    order(r).filter((key) => key !== 'action'),
  );
});

test('assignees group without regard to case or outer spaces, under the first spelling', () => {
  const r = newReview();
  assign(r, {
    decision: { owner: ' Sam Lee ', due: '2026-05-01' },
    action: { owner: 'SAM LEE', due: '2026-04-01' },
    need: { owner: 'Ana' },
    area: { owner: '   ' },
  });
  const list = openItems(r, '', today);
  const total = order(r).length;
  assert.deepEqual(labels(list), [
    `Everyone (${total})`,
    'Ana (1)',
    'Sam Lee (2)',
    `Unassigned (${total - 3})`,
  ]);
  const sam = list.choices.find(({ label }) => label === 'Sam Lee').key;
  assert.deepEqual(keys(openItems(r, sam, today)), ['action', 'decision']);
  assert.deepEqual(labels(openItems(r, sam, today)), labels(list));
  const unassigned = openItems(r, list.choices.at(-1).key, today);
  assert.equal(unassigned.items.length, total - 3);
  assert.ok(keys(unassigned).includes('area'));
});

test('the filter appears only when there is more than one group', () => {
  const r = newReview();
  assert.deepEqual(openItems(r, '', today).choices, []);
  for (const key of order(r)) record(r, key).owner = 'Ana';
  assert.deepEqual(openItems(r, '', today).choices, []);
  record(r, 'need').owner = 'Ben';
  assert.deepEqual(labels(openItems(r, '', today)), [
    `Everyone (${order(r).length})`,
    `Ana (${order(r).length - 1})`,
    'Ben (1)',
  ]);
  close(r, ...order(r));
  assert.deepEqual(openItems(r, '', today), { items: [], choices: [], owner: '' });
});

test('names that look like internal keys stay separate from Everyone and Unassigned', () => {
  const r = newReview();
  const names = ['all', 'Everyone', 'Unassigned', 'none', '@none', '__proto__', '0'];
  names.forEach((owner, i) => (record(r, order(r)[i]).owner = owner));
  const { choices, items } = openItems(r, '', today);
  assert.equal(items.length, order(r).length);
  assert.equal(new Set(choices.map(({ key }) => key)).size, names.length + 2);
  names.forEach((owner, i) => {
    const matches = choices.slice(1, -1).filter(({ label }) => label === owner);
    assert.equal(matches.length, 1);
    assert.deepEqual(keys(openItems(r, matches[0].key, today)), [order(r)[i]]);
  });
  assert.equal(choices.at(-1).label, 'Unassigned');
  assert.equal(choices.at(-1).count, order(r).length - names.length);
});

test('a filter whose group is gone falls back to everyone', () => {
  const r = newReview();
  assign(r, { decision: { owner: 'Ana' }, action: { owner: 'Ben' } });
  const ana = openItems(r, '', today).choices.find(({ label }) => label === 'Ana').key;
  assert.equal(openItems(r, ana, today).owner, ana);
  close(r, 'decision');
  const list = openItems(r, ana, today);
  assert.equal(list.owner, '');
  assert.equal(list.items.length, reviewStatus(r).outstanding.length);
});

test('an item is overdue from the day after its target date', () => {
  const r = newReview();
  assign(r, {
    decision: { due: '2026-03-09' },
    action: { due: '2026-03-10' },
    need: { due: '2026-03-11' },
  });
  const overdue = (day) => openItems(r, '', day).items.filter((i) => i.overdue);
  assert.deepEqual(
    overdue('2026-03-10').map(({ key }) => key),
    ['decision'],
  );
  assert.equal(overdue('2026-03-09').length, 0);
  assert.equal(overdue('2026-03-11').length, 2);
});

test('the CSV matches the filtered view, and the filter stays out of the project', () => {
  const p = { name: 'Site', layers: [], review: newReview() };
  assign(p.review, {
    decision: { owner: 'Ana', due: '2999-01-01' },
    action: { owner: 'ana', due: '2000-01-01', status: 'pending' },
    need: { owner: 'Ben "<b>"' },
  });
  let saved, view;
  const side = {};
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);
  const ui = reviewUI({
    esc,
    options: (obj, value) =>
      Object.entries(obj)
        .map(([k, v]) => `<option ${k === value ? 'selected' : ''}>${esc(v)}</option>`)
        .join(''),
    download: (text) => (saved = text),
    refresh: () => {
      ui.outline();
      view = ui.render();
    },
    work: {},
    side,
    getData: () => ({ p, hits: [], near: [] }),
    changed: () => assert.fail('The filter is not a project edit.'),
  });
  globalThis.matchMedia ??= () => ({ matches: false });
  const filter = (value) => ui.input({ dataset: { owner: '' }, value });
  const rows = () => {
    ui.click({ dataset: { matrix: 'log' } });
    return saved.split('\r\n').slice(1);
  };
  const total = order(p.review).length;
  ui.click({ dataset: { group: '-1' } });
  assert.ok(view.includes(`>${total} items shown · 1 overdue<`));
  assert.doesNotMatch(view, /<b>"/);
  assert.equal(rows().length, total);

  const before = JSON.stringify(p);
  filter('@ana');
  assert.ok(view.includes('>2 items shown · 1 overdue<'));
  assert.ok(view.includes('Overdue · 2000-01-01'));
  assert.ok(view.includes(`Open items (${total})`));
  assert.ok(side.innerHTML.includes(`Open items<small>${total}</small>`));
  const shown = [...view.matchAll(/data-jump="(\w+)"/g)].map(([, key]) => key);
  assert.deepEqual(shown, ['action', 'decision']);
  assert.deepEqual(
    rows().map((row) => row.split(',')[2]),
    ['"Proposed action"', '"Federal action and lead agency"'],
  );
  assert.equal(JSON.stringify(p), before);
  filter('@ben "<b>"');
  assert.ok(view.includes('>1 item shown · 0 overdue<'));

  // Undo can bring back another process without using the select.
  p.review.path = 'ce';
  ui.click({ dataset: { group: '-1' } });
  p.review.path = 'ea';
  ui.click({ dataset: { group: '-1' } });
  assert.ok(view.includes(`>${total} items shown`));
  filter('@ana');
  ui.reset();
  ui.click({ dataset: { group: '-1' } });
  assert.ok(view.includes(`>${total} items shown`));
});
