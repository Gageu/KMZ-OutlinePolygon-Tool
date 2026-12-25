import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftChecks, citationLinks } from '../src/draftChecks.js';

const project = {
  review: { path: 'ea' },
  doc: { sections: ['text', 'map', 'sepa', 'ce', 'sepa', 'results'].map((kind) => ({ kind })) },
};
const outdated = (review, path) => {
  assert.equal(review, project.review);
  return [{ key: 'water', group: 2, count: 1, label: path + ' question' }];
};

test('document warnings only include linked processes and do not duplicate repeated sections', () => {
  const checks = draftChecks(project, false, outdated);
  assert.deepEqual(checks.map((item) => item.path), ['sepa', 'ce']);
  const links = citationLinks(checks, String);
  assert.match(links, /citation:sepa:2:water/);
  assert.match(links, /citation:ce:2:water/);
  assert.deepEqual(draftChecks(project, false, () => []), []);
});

test('a direct worksheet checks the active process even if absent from Documents', () => {
  const checks = draftChecks(project, true, outdated);
  assert.deepEqual(checks.map((item) => item.path), ['ea']);
  assert.equal(project.review.path, 'ea');
});
