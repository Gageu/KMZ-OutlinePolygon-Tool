import { paths } from './workflows.js';

// Review exports one worksheet. Documents can contain several, including
// repeated sections for the same worksheet. Only check what will be exported.
export function draftChecks(project, direct, outdated) {
  const kinds = direct ? [project.review.path] : project.doc.sections.map((s) => s.kind);
  return [...new Set(kinds)]
    .filter((kind) => Object.hasOwn(paths, kind))
    .flatMap((kind) => outdated(project.review, kind).map((item) => ({ ...item, path: kind })));
}

export function trackingControl(project) {
  return `<label class="check draftTracking"><input type="checkbox" data-tracking ${project.tracking ? 'checked' : ''}>Include status, assignee and target dates</label>`;
}

export function citationLinks(checks, esc) {
  return checks
    .map(({ path, key, group, label, count }) =>
      `<button class="issue" data-act="citation:${path}:${group}:${key}">
        <span>${esc(label)}<small>${esc(paths[path])} · ${count} ${count === 1 ? 'citation' : 'citations'} to check</small></span>
        <span aria-hidden="true">→</span></button>`,
    )
    .join('');
}
