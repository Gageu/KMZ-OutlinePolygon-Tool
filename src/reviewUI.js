import { paths, stages, groups, record, reviewStatus, checked } from './workflows.js';
import { citeLayer, summary, csv } from './evidence.js';
import { icon } from './icons.js';
import { portals } from './catalog.js';

const guidance = {
  ea: ['NEPA review levels', 'https://uscode.house.gov/us/usc/t42/s4336/'],
  ce: [
    'CEQ exclusion inventory',
    'https://nepa.gov/agency-nepa-implementation/agency-categorical-exclusions',
  ],
  eis: ['NEPA statement contents', 'https://uscode.house.gov/us/usc/t42/s4332/'],
  sepa: ['Official checklist · WAC 197-11-960', 'https://app.leg.wa.gov/wac/default.aspx?cite=197-11-960'],
};

export function reviewUI({ esc, options, notify, download, refresh, work, side, getData, changed, intro }) {
  let group = 0;
  function outline() {
    const { p } = getData(),
      r = p.review;
    const list = groups(r);
    if (group >= list.length) group = 0;
    const progress = reviewStatus(r);
    side.innerHTML = `<div class="outlineNav">
      <label>Review process<select data-process>${options(paths, r.path)}</select></label>
      ${r.path === 'sepa' ? `<label class="check"><input type="checkbox" data-nonproject ${r.nonproject ? 'checked' : ''}>Nonproject proposal · Part D</label>` : ''}
      <div class="line"><h3>Worksheet</h3><span>${progress.done} / ${progress.total} reviewed</span></div>
      <progress max="${progress.total}" value="${progress.done}"></progress>
      ${list.map(([title, tasks], i) => `<button data-group="${i}" aria-pressed="${group === i}">${title}<small>${tasks.filter(([k]) => checked(record(r, k))).length}/${tasks.length}</small></button>`).join('')}
      <button data-group="-1" aria-pressed="${group === -1}">Open items<small>${progress.outstanding.length}</small></button>
      <hr><button class="outline wide" data-act="attachReview">${icon('plus')}Add to document</button></div>`;
  }
  function matrix(m) {
    return `<div class="matrix"><table><thead><tr><th>Comparison</th>${m.names.map((v, i) => `<th><input aria-label="Alternative ${i + 1}" data-col="${i}" value="${esc(v)}"></th>`).join('')}<th></th></tr></thead><tbody>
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
    const [title, tasks] = open ? ['Open items', progress.outstanding] : list[group];
    const today = new Date().toLocaleDateString('sv-SE');
    const mobile = Object.fromEntries(list.map(([t], i) => [i, t]));
    const head = `<div class="mobileOutline"><select aria-label="Review process" data-process>${options(paths, r.path)}</select>
      <select aria-label="Worksheet section" data-go>${options({ ...mobile, '-1': `Open items (${progress.outstanding.length})` }, String(group))}</select>
      ${r.path === 'sepa' ? `<label class="check"><input type="checkbox" data-nonproject ${r.nonproject ? 'checked' : ''}>Nonproject proposal · Part D</label>` : ''}</div>
      <div class="line"><div><h3>${paths[r.path]}</h3><h1>${title}</h1></div>
      <button class="primary" data-act="reviewWord">${icon('download')}Word draft</button></div>
      <div class="guide">${r.path === 'sepa' ? 'Working notes for the agency form. Confirm local procedures.' : 'Use the responsible agency’s current procedures.'} <a href="${url}" target="_blank" rel="noreferrer">${link} ↗</a></div>`;
    if (open)
      return (
        head +
        `<p>Items stay open until you record a response or rationale and mark them reviewed or not applicable. This tracks your work only.</p>
      <button class="outline" data-matrix="log">${icon('download')}Open items CSV</button>
      ${
        tasks
          .map(([key, label]) => {
            const rec = record(r, key);
            return `<button class="issue" data-group="${list.findIndex(([, items]) => items.some(([k]) => k === key))}" data-jump="${key}"><span>${label}<small>${esc(rec.owner || 'Unassigned')} · ${rec.status === 'pending' ? 'Follow-up' : 'Open'}</small></span><span class="${rec.due && rec.due < today ? 'flag' : ''}">${esc(rec.due)}</span>${icon('right')}</button>`;
          })
          .join('') ||
        '<p>All prompts have a recorded disposition. Confirm agency requirements separately.</p>'
      }`
      );
    return (
      head +
      (intro?.() || '') +
      tasks
        .map(([key, label, question, kinds]) => {
          const item = record(r, key);
          const related = kinds?.split(' ') || [];
          const matches = p.layers.map((l, i) => (related.includes(l.kind) ? i : -1)).filter((i) => i !== -1);
          const links = related
            .filter((k) => portals[k])
            .map(
              (k) =>
                `<a href="${portals[k][1]}" target="_blank" rel="noreferrer">${esc(portals[k][0])} ↗</a>`,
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
        <div class="pair"><label>Assigned to<input data-entry="owner" value="${esc(item.owner)}"></label><label>Target date<input type="date" data-entry="due" value="${esc(item.due)}"></label></div>
      </section>`;
        })
        .join('') +
      `<div class="line"><button data-group="${group - 1}" ${group === 0 ? 'disabled' : ''}>Previous</button>
    <button class="outline" data-group="${group + 1 === list.length ? -1 : group + 1}">${list[group + 1]?.[0] || 'Open items'} ${icon('right')}</button></div>
    <button class="outline wide mobileAttach" data-act="attachReview">Add to document</button>`
    );
  }
  function go(i, jump) {
    group = i;
    refresh();
    work.scrollTop = 0;
    if (jump) document.getElementById('task-' + jump)?.scrollIntoView({ block: 'start' });
    else if (matchMedia('(max-width:780px)').matches) work.scrollIntoView({ block: 'start' });
  }
  function click(b) {
    const { group: g, jump, cite, matrix: op } = b.dataset;
    if (g !== undefined) {
      go(+g, jump);
      return;
    }
    if (cite === undefined && op === undefined) return;
    const { p, hits, near, result } = getData(),
      r = p.review,
      m = r.matrix;
    if (cite !== undefined) {
      const item = record(r, b.closest('[data-key]').dataset.key);
      const citation = citeLayer(p, +cite, result, hits, near);
      if (!item.source.includes(citation)) item.source = [item.source, citation].filter(Boolean).join('\n');
      b.closest('section').querySelector('[data-entry=source]').value = item.source;
      changed('cite layer');
      notify('Added a snapshot of the layer citation.');
      return;
    }
    if (op === 'log') {
      const rows = reviewStatus(r).outstanding.map(([key, label]) => {
        const rec = record(r, key);
        return [
          p.name,
          paths[r.path],
          label,
          rec.status === 'pending' ? 'Follow-up' : 'Open',
          rec.owner,
          rec.due,
          rec.text,
          rec.source,
        ];
      });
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
    render,
    outline,
    input,
    click,
    reset() {
      group = 0;
    },
  };
}
