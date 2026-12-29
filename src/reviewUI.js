import { paths, stages, groups, record, reviewStatus, checked, openItems } from './workflows.js';
import { citeLayer, cite, staleCitations, summary, csv } from './evidence.js';
import { icon } from './icons.js';
import { mapSites } from './catalog.js';
import { trackingControl } from './draftChecks.js';

const guidance = {
  ea: ['NEPA as amended · section 106, level of review', 'https://nepa.gov/law-and-guidance/law'],
  ce: [
    'CEQ exclusion inventory',
    'https://nepa.gov/agency-nepa-implementation/agency-categorical-exclusions',
  ],
  eis: ['NEPA as amended · section 102, statement contents', 'https://nepa.gov/law-and-guidance/law'],
  sepa: ['Official checklist · WAC 197-11-960', 'https://app.leg.wa.gov/wac/default.aspx?cite=197-11-960'],
};

export function reviewUI({ esc, options, notify, download, refresh, work, side, getData, changed, intro }) {
  let group = 0,
    path,
    owner = '';
  // The view and its CSV share this list. The filter is never part of the project.
  function openList(r) {
    const list = openItems(r, owner, new Date().toLocaleDateString('sv-SE'));
    owner = list.owner;
    return list;
  }
  const stale = (item) => {
    const { p, hits, near, result } = getData();
    return staleCitations(item, p, result, hits, near);
  };
  // Prompts whose citations no longer match the screening.
  const outdated = (r, path = r.path) =>
    groups(r, path).flatMap(([, prompts], group) =>
      prompts
        .map(([key, label]) => ({ group, key, label, count: stale(record(r, key, path)).length }))
        .filter(({ count }) => count),
    );
  // These need a person to decide, so they have no update button.
  const byHand = {
    gone: 'This layer was renamed, removed or given another source after you cited it.',
    shared:
      'Another layer has the same name and source. Give each its own name in Layer details, then correct this citation by hand.',
  };
  const staleHtml = (item) =>
    stale(item)
      .map(
        ({ state, name, shown }, i) =>
          `<div class="stale"><p><b>${byHand[state] ? 'Check this citation' : 'Citation out of date'}</b> · ${esc(name)}<br>${
            byHand[state] ||
            `${state === 'edited' ? 'The cited text was edited, so check it by hand. ' : ''}Now: ${esc(shown)}`
          }</p>${byHand[state] ? '' : `<button type="button" class="outline" data-update="${i}">${state === 'old' ? 'Update citation' : 'Add current result'}</button>`}</div>`,
      )
      .join('');
  function outline() {
    const { p } = getData(),
      r = p.review;
    // Undo can change the process too, so check on every redraw.
    if (path !== r.path) owner = '';
    path = r.path;
    const list = groups(r);
    if (group >= list.length) group = 0;
    const progress = reviewStatus(r);
    const checks = outdated(r).reduce((n, { count }) => n + count, 0);
    side.innerHTML = `<div class="outlineNav">
      <label>Review process<select data-process>${options(paths, r.path)}</select></label>
      ${r.path === 'sepa' ? `<label class="check"><input type="checkbox" data-nonproject ${r.nonproject ? 'checked' : ''}>Nonproject proposal · Part D</label>` : ''}
      <div class="line"><h3>Worksheet</h3><span>${progress.done} / ${progress.total} reviewed</span></div>
      <progress aria-label="Worksheet items reviewed" max="${progress.total}" value="${progress.done}"></progress>
      ${list.map(([title, tasks], i) => `<button data-group="${i}" aria-pressed="${group === i}">${title}<small>${tasks.filter(([k]) => checked(record(r, k))).length}/${tasks.length}</small></button>`).join('')}
      <button data-group="-1" aria-pressed="${group === -1}">Open items<small>${progress.outstanding.length}</small></button>
      ${checks ? `<button class="warning" data-group="-1">Citations to check<small>${checks}</small></button>` : ''}
      <hr><button class="outline wide" data-act="attachReview">${icon('plus')}Add to document</button></div>`;
  }
  function matrix(m) {
    return `<div class="matrix"><table><thead><tr><th>Comparison</th>${m.names.map((v, i) => `<th><input aria-label="Alternative ${i + 1}" data-col="${i}" value="${esc(v)}"></th>`).join('')}<th><span class="sr">Row actions</span></th></tr></thead><tbody>
    ${m.rows.map((row, j) => `<tr>${row.map((v, i) => `<td><textarea rows="3" aria-label="${esc(i ? m.names[i - 1] : 'Topic')} · row ${j + 1}" data-row="${j}" data-col="${i}">${esc(v)}</textarea></td>`).join('')}<td><button data-matrix="${j}" aria-label="Delete comparison row ${j + 1}">${icon('x')}</button></td></tr>`).join('')}
    </tbody></table></div>
    <div class="actions"><button data-matrix="row">+ Topic</button><button data-matrix="column">+ Alternative</button>${m.names.length > 2 ? '<button data-matrix="pop">Remove last alternative</button>' : ''}</div>
    <p class="fine">This table is shared between the assessment and EIS. Summarize your findings below.</p>`;
  }
  function render() {
    const { p, hits, near, result } = getData(),
      r = p.review;
    const list = groups(r);
    const progress = reviewStatus(r);
    const [link, url] = guidance[r.path];
    const open = group === -1;
    const [title, tasks] = open ? ['Open items'] : list[group];
    const mobile = Object.fromEntries(list.map(([t], i) => [i, t]));
    const head = `<div class="mobileOutline"><select aria-label="Review process" data-process>${options(paths, r.path)}</select>
      <select aria-label="Worksheet section" data-go>${options({ ...mobile, '-1': `Open items (${progress.outstanding.length})` }, String(group))}</select>
      ${r.path === 'sepa' ? `<label class="check"><input type="checkbox" data-nonproject ${r.nonproject ? 'checked' : ''}>Nonproject proposal · Part D</label>` : ''}</div>
      <div class="line"><div><h3>${paths[r.path]}</h3><h1>${title}</h1></div>
      <button class="primary" data-act="reviewWord">${icon('download')}Word draft</button></div>
      ${trackingControl(p)}
      <div class="guide">${r.path === 'sepa' ? 'Working notes for the agency form. Confirm local procedures.' : 'Use the responsible agency’s current procedures.'} <a href="${url}" target="_blank" rel="noreferrer">${link} ↗</a></div>`;
    if (open) {
      const { items, choices } = openList(r);
      const checks = outdated(r);
      const names = Object.fromEntries(choices.map(({ key, label, count }) => [key, `${label} (${count})`]));
      return (
        head +
        (checks.length
          ? `<p class="warning">Screening changed after these prompts cited it. Open each one to update its citation.</p>${checks
              .map(
                ({ group, key, label, count }) =>
                  `<button class="issue" data-group="${group}" data-jump="${key}"><span>${label}<small>${count} ${count === 1 ? 'citation' : 'citations'} to check</small></span>${icon('right')}</button>`,
              )
              .join('')}<hr>`
          : '') +
        `<p>Items stay open until you record a response or rationale and mark them reviewed or not applicable. This tracks your work only.</p>
      <div class="line openFilter">${choices.length ? `<label>Assigned to<select data-owner>${options(names, owner)}</select></label>` : ''}
      <button class="outline" data-matrix="log">${icon('download')}Open items CSV</button></div>
      ${
        items.length
          ? `<p class="fine">${items.length} ${items.length === 1 ? 'item' : 'items'} shown · ${items.filter((i) => i.overdue).length} overdue</p>`
          : '<p>All prompts have a recorded disposition. Confirm agency requirements separately.</p>'
      }
      ${items
        .map(
          ({ key, label, item, name, overdue }) =>
            `<button class="issue" data-group="${list.findIndex(([, prompts]) => prompts.some(([k]) => k === key))}" data-jump="${key}"><span>${label}<small>${esc(name || 'Unassigned')} · ${item.status === 'pending' ? 'Follow-up' : 'Open'}</small></span><span class="${overdue ? 'flag' : ''}">${overdue ? 'Overdue · ' : ''}${esc(item.due)}</span>${icon('right')}</button>`,
        )
        .join('')}`
      );
    }
    return (
      head +
      (intro?.() || '') +
      tasks
        .map(([key, label, question, kinds]) => {
          const item = record(r, key);
          const related = kinds?.split(' ') || [];
          const matches = p.layers.map((l, i) => (related.includes(l.kind) ? i : -1)).filter((i) => i !== -1);
          const links = related
            .filter((k) => mapSites[k])
            .map(
              (k) =>
                `<a href="${mapSites[k][1]}" target="_blank" rel="noreferrer">${esc(mapSites[k][0])} ↗</a>`,
            );
          return `<section class="block prompt" id="task-${key}" data-key="${key}">
        <div class="line"><h2>${label}</h2><select data-entry="status" aria-label="Status for ${label}">${options(stages, item.status)}</select></div>
        <p>${question}</p>
        ${key === 'matrix' ? matrix(r.matrix) : ''}
        ${
          related.length
            ? `<details class="related" ${matches.length ? 'open' : ''}><summary>Related evidence · ${matches.length} layers</summary>
        ${matches.map((i) => `<div class="line"><span><b>${esc(p.layers[i].name)}</b> · ${esc(summary(p, i, result, hits, near))}</span><button class="outline" data-cite="${i}">Cite layer</button></div>`).join('')}
        ${links.join(' ')}<button data-page="screen">Open screening ${icon('right')}</button></details>`
            : ''
        }
        <label>Response or rationale<textarea data-entry="text" rows="4" placeholder="Record findings, assumptions and unresolved questions…">${esc(item.text)}</textarea></label>
        <label>Evidence and references<textarea data-entry="source" rows="2" placeholder="Source, date, page or record ID…">${esc(item.source)}</textarea></label>
        <div class="staleList">${staleHtml(item)}</div>
        <div class="pair"><label>Assigned to<input data-entry="owner" value="${esc(item.owner)}"></label><label>Target date<input type="date" data-entry="due" value="${esc(item.due)}"></label></div>
      </section>`;
        })
        .join('') +
      `<div class="line"><button data-group="${group - 1}" ${group === 0 ? 'disabled' : ''}>Previous</button>
    <button class="outline" data-group="${group + 1 === list.length ? -1 : group + 1}">${list[group + 1]?.[0] || 'Open items'} ${icon('right')}</button></div>
    <button class="outline wide mobileAttach" data-act="attachReview">Add to document</button>`
    );
  }
  function go(i, jump, checkCitation = false) {
    group = i;
    refresh();
    work.scrollTop = 0;
    if (jump) {
      const prompt = document.getElementById('task-' + jump);
      const citation = checkCitation && prompt?.querySelector('.stale');
      if (citation) {
        citation.tabIndex = -1;
        citation.scrollIntoView({ block: 'center' });
        citation.focus({ preventScroll: true });
      } else {
        prompt?.scrollIntoView({ block: 'start' });
        prompt?.querySelector('[data-entry=status]')?.focus({ preventScroll: true });
      }
    } else if (matchMedia('(max-width:780px)').matches) work.scrollIntoView({ block: 'start' });
  }
  function click(b) {
    const { group: g, jump, cite: layer, update, matrix: op } = b.dataset;
    if (g !== undefined) {
      go(+g, jump);
      return;
    }
    if (layer === undefined && update === undefined && op === undefined) return;
    const { p, hits, near, result, waiting } = getData(),
      r = p.review,
      m = r.matrix;
    if (layer !== undefined || update !== undefined) {
      if (waiting) return notify('The outline is still being calculated. Cite the layer when it is ready.');
      if (!result)
        return notify('Citing a layer needs a verified boundary. Check the Boundary tab on the Map page.');
      const section = b.closest('section');
      const item = record(r, section.dataset.key);
      const citation =
        update === undefined ? citeLayer(p, +layer, result, hits, near) : stale(item)[+update].now;
      const replaced = cite(item, citation, p.layers);
      const source = section.querySelector('[data-entry=source]');
      source.value = item.source;
      section.querySelector('.staleList').innerHTML = staleHtml(item);
      // Focus a button, because Ctrl+Z in the text field would not undo this.
      if (update !== undefined)
        (
          section.querySelector('[data-update]') ||
          section.querySelector('details[open] [data-cite]') ||
          section.querySelector('[data-entry=status]')
        ).focus();
      changed(replaced ? 'update citation' : 'cite layer');
      outline();
      notify(replaced ? 'Updated the citation.' : 'Added a snapshot of the layer citation.');
      return;
    }
    if (op === 'log') {
      const rows = openList(r).items.map(({ label, item }) => [
        p.name,
        paths[r.path],
        label,
        item.status === 'pending' ? 'Follow-up' : 'Open',
        item.owner,
        item.due,
        item.text,
        item.source,
      ]);
      return download(
        csv([
          ['Project', 'Process', 'Item', 'Status', 'Assigned to', 'Target', 'Response', 'Evidence'],
          ...rows,
        ]),
        'open-items.csv',
        'text/csv',
      );
    }
    changed('edit alternatives table');
    if (op === 'row') m.rows.push(Array(m.names.length + 1).fill(''));
    else if (op === 'column') {
      m.names.push('Alternative ' + m.names.length);
      m.rows.forEach((row) => row.push(''));
    } else if (op === 'pop' && m.names.length > 2) {
      notify('Removed ' + (m.names.pop() || 'alternative'), true);
      m.rows.forEach((row) => row.pop());
    } else if (Number.isInteger(+op))
      notify('Removed ' + (m.rows.splice(+op, 1)[0][0] || 'comparison row'), true);
    refresh();
  }
  function input(t) {
    const d = t.dataset;
    const r = getData().p.review;
    if (d.process !== undefined) {
      r.path = t.value;
      changed('change review process');
      go(0);
      return;
    }
    if (d.go !== undefined) {
      go(+t.value);
      return;
    }
    if (d.owner !== undefined) {
      owner = t.value;
      refresh();
      return;
    }
    if (d.nonproject !== undefined) {
      r.nonproject = t.checked;
      changed('change proposal type');
      go(0);
      return;
    }
    if (d.entry) {
      const item = record(r, t.closest('[data-key]').dataset.key);
      if (d.entry === 'status' && ['ready', 'na'].includes(t.value) && !item.text.trim()) {
        t.value = item.status;
        notify('Write a response or rationale before closing this item.');
        return;
      }
      item[d.entry] = t.value;
      if (d.entry === 'text' && !item.text.trim() && ['ready', 'na'].includes(item.status)) {
        item.status = 'open';
        t.closest('section').querySelector('select').value = 'open';
      }
      if (d.entry === 'source') t.closest('section').querySelector('.staleList').innerHTML = staleHtml(item);
      changed('edit worksheet', `review:${r.path}:${t.closest('[data-key]').dataset.key}:${d.entry}`);
      outline();
    }
    if (d.col !== undefined) {
      const m = r.matrix;
      (d.row === undefined ? m.names : m.rows[+d.row])[+d.col] = t.value;
      changed('edit alternatives table', `matrix:${d.row}:${d.col}`);
    }
  }
  return {
    outdated,
    go,
    render,
    outline,
    input,
    click,
    reset() {
      group = 0;
      owner = '';
    },
  };
}
